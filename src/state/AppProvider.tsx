import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import React, {
  PropsWithChildren,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppSnapshot,
  AuditReceipt,
  ApprovalDecision,
  ApprovalRequest,
  CaptureDraft,
  ChatMessage,
  DeviceCapability,
  NodeProfile,
  QueueItem,
  RemoteArtifact,
  RunEventSummary,
} from '../domain/types';
import { sha256Hex } from '../protocol/crypto';
import { createDemoProfile, DemoNodeTransport } from '../protocol/demoTransport';
import { FetchHttpClient, PinnedHttpClient } from '../protocol/http';
import { acceptRemoteInvitation, RemoteNodeTransport } from '../protocol/remoteTransport';
import { NodeTransport, RemoteFeatureUnavailableError } from '../protocol/transport';
import {
  configureLocalNotifications,
  ExpoPushRegistrationAdapter,
  PushRegistration,
  notifyApprovalWaiting,
  notifyRunCompleted,
} from '../services/notifications';
import { flushQueue } from '../services/syncEngine';
import { CredentialVault } from '../storage/credentialVault';
import { LocalStore } from '../storage/localStore';

const initialSnapshot: AppSnapshot = {
  profile: null,
  sessions: [],
  messages: {},
  runs: [],
  approvals: [],
  workflows: [],
  captures: [],
  queue: [],
  audit: [],
  sync: { reachability: 'unknown', state: 'idle', message: 'Not paired' },
};

type HttpClientFactory = (allowUnpinnedDevelopmentTransport: boolean) => PinnedHttpClient;

interface AppActions {
  pairDemo(): Promise<void>;
  pairRemote(input: {
    invitationJson: string;
    alias: string;
    deviceName: string;
    allowUnpinnedDevelopmentTransport: boolean;
  }): Promise<void>;
  refresh(): Promise<void>;
  sendMessage(sessionId: string, text: string): Promise<void>;
  decideApproval(approval: ApprovalRequest, decision: ApprovalDecision): Promise<void>;
  launchWorkflow(workflowId: string): Promise<void>;
  loadRunEvents(runId: string): Promise<RunEventSummary[]>;
  fetchArtifact(runId: string, artifactId: string): Promise<RemoteArtifact>;
  cancelRun(runId: string): Promise<void>;
  engageKillSwitch(): Promise<void>;
  addCapture(capture: CaptureDraft): Promise<void>;
  syncNow(): Promise<void>;
  clearQueue(): void;
  removeQueueItem(id: string): void;
  unpair(): Promise<{ remoteRevoked: boolean }>;
  setDemoConnectivity(online: boolean): void;
  setNotificationPreference(
    preference: NodeProfile['notificationPreference'],
  ): Promise<PushRegistration | null>;
}

interface AppContextValue {
  snapshot: AppSnapshot;
  loading: boolean;
  error: string | null;
  clearError(): void;
  actions: AppActions;
}

const AppContext = createContext<AppContextValue | null>(null);

function id(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function requireCapability(profile: NodeProfile, capability: DeviceCapability): void {
  if (!profile.capabilities.includes(capability)) {
    throw new Error(`This paired device does not have the ${capability} capability.`);
  }
}

function normalizeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected mobile controller error.';
}

function prependAudit(receipt: AuditReceipt, current: AuditReceipt[]): AuditReceipt[] {
  return [receipt, ...current].slice(0, 100);
}

export function AppProvider({
  children,
  httpClientFactory = (allow) => new FetchHttpClient(allow),
}: PropsWithChildren<{ httpClientFactory?: HttpClientFactory }>) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const snapshotRef = useRef(snapshot);
  const transportRef = useRef<NodeTransport | null>(null);
  const syncingRef = useRef(false);
  const forcedDemoOfflineRef = useRef(false);
  const localStore = useMemo(() => new LocalStore(), []);
  const vault = useMemo(() => new CredentialVault(), []);

  const commit = useCallback((update: (current: AppSnapshot) => AppSnapshot) => {
    setSnapshot((current) => {
      const next = update(current);
      snapshotRef.current = next;
      return next;
    });
  }, []);

  const buildTransport = useCallback(
    async (profile: NodeProfile): Promise<NodeTransport> => {
      if (profile.mode === 'demo') return new DemoNodeTransport();
      const secret = await vault.readDeviceSecret(profile.deviceId);
      if (!secret) throw new Error('Device credential is missing from secure storage. Pair again.');
      return new RemoteNodeTransport(
        profile,
        secret,
        httpClientFactory(profile.allowUnpinnedDevelopmentTransport),
        (nextSequence) =>
          commit((current) =>
            current.profile
              ? { ...current, profile: { ...current.profile, nextSequence } }
              : current,
          ),
      );
    },
    [commit, httpClientFactory, vault],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      const saved = await localStore.load();
      if (!active) return;
      const hydrated = saved ?? initialSnapshot;
      snapshotRef.current = hydrated;
      setSnapshot(hydrated);
      if (hydrated.profile) {
        try {
          transportRef.current = await buildTransport(hydrated.profile);
        } catch (hydrateError) {
          setError(normalizeError(hydrateError));
        }
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [buildTransport, localStore]);

  useEffect(() => {
    if (!loading) {
      void localStore.save(snapshot).catch((storageError) => setError(normalizeError(storageError)));
    }
  }, [loading, localStore, snapshot]);

  useEffect(() => {
    return NetInfo.addEventListener((network) => {
      const profile = snapshotRef.current.profile;
      if (!profile || profile.mode === 'demo') return;
      if (network.isConnected === false) {
        commit((current) => ({
          ...current,
          sync: {
            reachability: 'offline',
            state: current.queue.length > 0 ? 'blocked' : 'idle',
            message: current.queue.length > 0 ? 'Offline · queued work is held locally' : 'Offline',
          },
        }));
      }
    });
  }, [commit]);

  const refresh = useCallback(async () => {
    const transport = transportRef.current;
    const profile = snapshotRef.current.profile;
    if (!transport || !profile) return;
    setError(null);
    if (profile.mode === 'demo' && forcedDemoOfflineRef.current) {
      commit((current) => ({
        ...current,
        sync: { reachability: 'offline', state: 'blocked', message: 'Demo node is offline' },
      }));
      return;
    }
    const reachable = await transport.checkHealth();
    if (!reachable) {
      commit((current) => ({
        ...current,
        sync: {
          reachability: 'offline',
          state: current.queue.length > 0 ? 'blocked' : 'idle',
          message: 'Node unreachable · no queued action was executed',
        },
      }));
      return;
    }

    const safe = async <T,>(operation: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await operation();
      } catch (operationError) {
        if (!(operationError instanceof RemoteFeatureUnavailableError)) {
          setError(normalizeError(operationError));
        }
        return fallback;
      }
    };
    const runs = await safe(() => transport.listRuns(), snapshotRef.current.runs);
    const [sessions, approvals, workflows] = await Promise.all([
      safe(() => transport.listSessions(), snapshotRef.current.sessions),
      safe(() => transport.listApprovals(runs), snapshotRef.current.approvals),
      safe(() => transport.listWorkflows(), snapshotRef.current.workflows),
    ]);
    const messageEntries = await Promise.all(
      sessions.map(async (session) => [
        session.id,
        await safe(
          () => transport.listMessages(session.id),
          snapshotRef.current.messages[session.id] ?? [],
        ),
      ] as const),
    );
    const old = snapshotRef.current;
    const newApprovals = approvals.filter(
      (candidate) => !old.approvals.some((known) => known.requestId === candidate.requestId),
    );
    const completedRuns = runs.filter((candidate) => {
      const known = old.runs.find((run) => run.runId === candidate.runId);
      return known && known.status !== candidate.status && ['completed', 'failed'].includes(candidate.status);
    });
    commit((current) => ({
      ...current,
      sessions,
      messages: Object.fromEntries(messageEntries),
      runs,
      approvals,
      workflows,
      profile: current.profile ? { ...current.profile, lastSeenAtMs: Date.now() } : null,
      sync: { reachability: 'online', state: 'idle', lastSyncAtMs: Date.now(), message: 'Node online' },
    }));
    if (profile.notificationPreference !== 'off') {
      await Promise.all([
        ...newApprovals.map(notifyApprovalWaiting),
        ...completedRuns.map(notifyRunCompleted),
      ]).catch(() => undefined);
    }
  }, [commit]);

  const syncNow = useCallback(async () => {
    if (syncingRef.current) return;
    const transport = transportRef.current;
    const current = snapshotRef.current;
    if (!transport || !current.profile || current.queue.length === 0) return;
    syncingRef.current = true;
    commit((value) => ({
      ...value,
      sync: { ...value.sync, state: 'syncing', message: 'Synchronizing queued work…' },
    }));
    try {
      const reachable =
        !(current.profile.mode === 'demo' && forcedDemoOfflineRef.current) &&
        (await transport.checkHealth());
      const result = await flushQueue(
        current.queue,
        reachable,
        current.profile.capabilities,
        transport,
      );
      const sent = new Set(result.sentIds);
      const failedById = new Map(result.failed.map((item) => [item.id, item]));
      const audit = current.queue.map((item) => ({
        deviceId: current.profile!.deviceId,
        capability: item.requiredCapability,
        timestampMs: Date.now(),
        requestDigest: sha256Hex(JSON.stringify(item.payload)),
        result: sent.has(item.id) ? ('accepted' as const) : reachable ? ('failed' as const) : ('queued' as const),
        ...(sent.has(item.id) ? { resultId: item.id } : {}),
      }));
      commit((value) => ({
        ...value,
        queue: value.queue
          .filter((item) => !sent.has(item.id))
          .map((item) => failedById.get(item.id) ?? item),
        audit: [...audit, ...value.audit].slice(0, 100),
        sync: {
          reachability: reachable ? 'online' : 'offline',
          state: result.blockedReason ? 'blocked' : result.failed.length ? 'error' : 'idle',
          ...(reachable ? { lastSyncAtMs: Date.now() } : {}),
          message:
            result.blockedReason ??
            (result.failed.length
              ? `${result.failed.length} queued item(s) need attention`
              : `${result.sentIds.length} queued item(s) synchronized`),
        },
      }));
      if (result.sentIds.length > 0) await refresh();
    } finally {
      syncingRef.current = false;
    }
  }, [commit, refresh]);

  useEffect(() => {
    if (
      !loading &&
      snapshot.profile &&
      snapshot.sync.reachability === 'online' &&
      snapshot.queue.some((item) => item.state === 'queued')
    ) {
      void syncNow();
    }
  }, [loading, snapshot.profile, snapshot.queue, snapshot.sync.reachability, syncNow]);

  const pairedDeviceId = snapshot.profile?.deviceId ?? null;
  useEffect(() => {
    if (loading || !pairedDeviceId) return;
    const refreshAndFlush = () => {
      void refresh().then(() => syncNow()).catch((cause) => setError(normalizeError(cause)));
    };
    refreshAndFlush();
    const timer = setInterval(refreshAndFlush, 60_000);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshAndFlush();
    });
    const network = NetInfo.addEventListener((state) => {
      if (state.isConnected === true) refreshAndFlush();
    });
    return () => {
      clearInterval(timer);
      appState.remove();
      network();
    };
  }, [loading, pairedDeviceId, refresh, syncNow]);

  const pairDemo = useCallback(async () => {
    const profile = createDemoProfile();
    transportRef.current = new DemoNodeTransport();
    forcedDemoOfflineRef.current = false;
    commit(() => ({
      ...initialSnapshot,
      profile,
      sync: { reachability: 'online', state: 'idle', message: 'Demo node online' },
    }));
    await configureLocalNotifications().catch(() => false);
    await refresh();
  }, [commit, refresh]);

  const pairRemote = useCallback(
    async (input: {
      invitationJson: string;
      alias: string;
      deviceName: string;
      allowUnpinnedDevelopmentTransport: boolean;
    }) => {
      setError(null);
      const client = httpClientFactory(input.allowUnpinnedDevelopmentTransport);
      const result = await acceptRemoteInvitation(
        input.invitationJson,
        input.alias,
        input.deviceName,
        client,
        input.allowUnpinnedDevelopmentTransport,
      );
      await vault.saveDeviceSecret(result.accepted.device_id, result.accepted.device_secret);
      transportRef.current = new RemoteNodeTransport(
        result.profile,
        result.accepted.device_secret,
        client,
        (nextSequence) =>
          commit((current) =>
            current.profile
              ? { ...current, profile: { ...current.profile, nextSequence } }
              : current,
          ),
      );
      commit(() => ({
        ...initialSnapshot,
        profile: result.profile,
        sync: { reachability: 'unknown', state: 'idle', message: 'Checking node…' },
      }));
      await configureLocalNotifications().catch(() => false);
      await refresh();
    },
    [commit, httpClientFactory, refresh, vault],
  );

  const sendMessage = useCallback(
    async (sessionId: string, text: string) => {
      const current = snapshotRef.current;
      if (!current.profile || !transportRef.current) throw new Error('Pair a node first.');
      requireCapability(current.profile, 'chat');
      const clean = text.trim();
      if (!clean) return;
      if (current.sync.reachability !== 'online') {
        const queuedMessage: ChatMessage = {
          id: id('message'),
          sessionId,
          role: 'user',
          text: clean,
          createdAtMs: Date.now(),
          delivery: 'queued',
        };
        const queueItem: QueueItem = {
          id: id('queue'),
          payload: { kind: 'chat', sessionId, text: clean },
          requiredCapability: 'chat',
          createdAtMs: Date.now(),
          state: 'queued',
          attempts: 0,
        };
        commit((value) => ({
          ...value,
          messages: {
            ...value.messages,
            [sessionId]: [...(value.messages[sessionId] ?? []), queuedMessage],
          },
          queue: [...value.queue, queueItem],
          sync: { ...value.sync, state: 'blocked', message: 'Prompt queued until node is reachable' },
        }));
        return;
      }
      const message = await transportRef.current.sendMessage(sessionId, clean);
      commit((value) => ({
        ...value,
        messages: {
          ...value.messages,
          [sessionId]: [...(value.messages[sessionId] ?? []), message],
        },
        audit: prependAudit(
          {
            deviceId: current.profile!.deviceId,
            capability: 'chat',
            timestampMs: Date.now(),
            requestDigest: sha256Hex(clean),
            result: 'accepted',
            resultId: message.id,
          },
          value.audit,
        ),
      }));
    },
    [commit],
  );

  const decideApproval = useCallback(
    async (approval: ApprovalRequest, decision: ApprovalDecision) => {
      const current = snapshotRef.current;
      if (!current.profile || !transportRef.current) throw new Error('Pair a node first.');
      requireCapability(current.profile, 'approve');
      if (current.sync.reachability !== 'online') {
        throw new Error('Approvals are never queued offline. Reconnect and review the current digest.');
      }
      if (!/^[a-fA-F0-9]{64}$/.test(approval.operationSha256)) {
        throw new Error('Approval operation digest is invalid.');
      }
      await transportRef.current.decideApproval(approval, decision);
      commit((value) => ({
        ...value,
        approvals: value.approvals.map((item) =>
          item.requestId === approval.requestId
            ? {
                ...item,
                state:
                  decision === 'deny'
                    ? 'denied'
                    : decision === 'allow_for_run'
                      ? 'approved_run'
                      : 'approved_once',
              }
            : item,
        ),
        audit: prependAudit(
          {
            deviceId: current.profile!.deviceId,
            capability: 'approve',
            timestampMs: Date.now(),
            requestDigest: approval.operationSha256,
            result: decision === 'deny' ? 'denied' : 'accepted',
            resultId: approval.requestId,
          },
          value.audit,
        ),
      }));
      await refresh();
    },
    [commit, refresh],
  );

  const launchWorkflow = useCallback(
    async (workflowId: string) => {
      const current = snapshotRef.current;
      if (!current.profile || !transportRef.current) throw new Error('Pair a node first.');
      requireCapability(current.profile, 'run_workflows');
      if (current.sync.reachability !== 'online') {
        const queueItem: QueueItem = {
          id: id('queue'),
          payload: { kind: 'workflow', workflowId },
          requiredCapability: 'run_workflows',
          createdAtMs: Date.now(),
          state: 'queued',
          attempts: 0,
        };
        commit((value) => ({ ...value, queue: [...value.queue, queueItem] }));
        return;
      }
      const run = await transportRef.current.launchWorkflow(workflowId);
      commit((value) => ({
        ...value,
        runs: [run, ...value.runs],
        audit: prependAudit(
          {
            deviceId: current.profile!.deviceId,
            capability: 'run_workflows',
            timestampMs: Date.now(),
            requestDigest: sha256Hex(workflowId),
            result: 'accepted',
            resultId: run.runId,
          },
          value.audit,
        ),
      }));
    },
    [commit],
  );

  const loadRunEvents = useCallback(async (runId: string): Promise<RunEventSummary[]> => {
    const current = snapshotRef.current;
    if (!current.profile || !transportRef.current) throw new Error('Pair a node first.');
    requireCapability(current.profile, 'view_events');
    if (current.sync.reachability !== 'online') {
      throw new Error('Run evidence is only refreshed while the paired node is online.');
    }
    return transportRef.current.listRunEvents(runId);
  }, []);

  const fetchArtifact = useCallback(
    async (runId: string, artifactId: string): Promise<RemoteArtifact> => {
      const current = snapshotRef.current;
      if (!current.profile || !transportRef.current) throw new Error('Pair a node first.');
      requireCapability(current.profile, 'read_artifacts');
      if (current.sync.reachability !== 'online') {
        throw new Error('Artifacts are not copied to mobile automatically. Reconnect to fetch this one.');
      }
      return transportRef.current.fetchArtifact(runId, artifactId);
    },
    [],
  );

  const cancelRun = useCallback(
    async (runId: string) => {
      const current = snapshotRef.current;
      if (!current.profile || !transportRef.current) throw new Error('Pair a node first.');
      requireCapability(current.profile, 'cancel');
      if (current.sync.reachability !== 'online') {
        throw new Error('Cancellation is never queued offline because the run may have changed.');
      }
      await transportRef.current.cancelRun(runId);
      commit((value) => ({
        ...value,
        audit: prependAudit(
          {
            deviceId: current.profile!.deviceId,
            capability: 'cancel',
            timestampMs: Date.now(),
            requestDigest: sha256Hex(`cancel:${runId}`),
            result: 'accepted',
            resultId: runId,
          },
          value.audit,
        ),
      }));
      await refresh();
    },
    [commit, refresh],
  );

  const engageKillSwitch = useCallback(async () => {
    const current = snapshotRef.current;
    if (!current.profile || !transportRef.current) throw new Error('Pair a node first.');
    requireCapability(current.profile, 'kill');
    if (current.sync.reachability !== 'online') {
      throw new Error('The emergency stop cannot be queued. Reconnect to engage it immediately.');
    }
    await transportRef.current.engageKillSwitch();
    commit((value) => ({
      ...value,
      audit: prependAudit(
        {
          deviceId: current.profile!.deviceId,
          capability: 'kill',
          timestampMs: Date.now(),
          requestDigest: sha256Hex(`kill:${current.profile!.runnerId}:${Date.now()}`),
          result: 'accepted',
        },
        value.audit,
      ),
    }));
    await refresh();
  }, [commit, refresh]);

  const addCapture = useCallback(
    async (capture: CaptureDraft) => {
      const current = snapshotRef.current;
      if (!current.profile) throw new Error('Pair a node first.');
      requireCapability(current.profile, 'capture');
      const queueItem: QueueItem = {
        id: id('queue'),
        payload: { kind: 'capture', capture },
        requiredCapability: 'capture',
        createdAtMs: Date.now(),
        state: 'queued',
        attempts: 0,
      };
      commit((value) => ({
        ...value,
        captures: [capture, ...value.captures],
        queue: [...value.queue, queueItem],
        sync: {
          ...value.sync,
          message:
            value.sync.reachability === 'online'
              ? 'Capture queued for synchronization'
              : 'Capture saved offline',
        },
      }));
    },
    [commit],
  );

  const clearQueue = useCallback(
    () =>
      commit((current) => ({
        ...current,
        queue: [],
        sync: { ...current.sync, state: 'idle', message: 'Queued work cleared' },
      })),
    [commit],
  );

  const removeQueueItem = useCallback(
    (queueId: string) =>
      commit((current) => ({
        ...current,
        queue: current.queue.filter((item) => item.id !== queueId),
      })),
    [commit],
  );

  const unpair = useCallback(async () => {
    const current = snapshotRef.current;
    let remoteRevoked = current.profile?.mode !== 'remote';
    let revokeWarning: string | null = null;
    if (transportRef.current && current.sync.reachability === 'online') {
      try {
        await transportRef.current.revokeDevice();
        remoteRevoked = true;
      } catch (cause) {
        revokeWarning = `The local credential was deleted, but the node did not confirm remote revocation (${normalizeError(cause)}). Revoke device ${current.profile?.deviceId ?? 'unknown'} from the node before treating it as removed.`;
      }
    } else if (current.profile?.mode === 'remote') {
      revokeWarning = `The local credential was deleted while offline. Revoke device ${current.profile.deviceId} from the node before treating it as removed.`;
    }
    if (current.profile?.mode === 'remote') {
      await vault.removeDeviceSecret(current.profile.deviceId);
    }
    transportRef.current = null;
    await localStore.clear();
    commit(() => initialSnapshot);
    if (revokeWarning) setError(revokeWarning);
    return { remoteRevoked };
  }, [commit, localStore, vault]);

  const setDemoConnectivity = useCallback(
    (online: boolean) => {
      if (snapshotRef.current.profile?.mode !== 'demo') return;
      forcedDemoOfflineRef.current = !online;
      commit((current) => ({
        ...current,
        sync: {
          reachability: online ? 'online' : 'offline',
          state: online ? 'idle' : current.queue.length ? 'blocked' : 'idle',
          message: online ? 'Demo node online' : 'Demo node offline · work stays local',
        },
      }));
    },
    [commit],
  );

  const setNotificationPreference = useCallback(
    async (preference: NodeProfile['notificationPreference']) => {
      let registration: PushRegistration | null = null;
      if (preference === 'local') await configureLocalNotifications();
      if (preference === 'push-ready') {
        registration = await new ExpoPushRegistrationAdapter().register();
      }
      commit((current) => ({
        ...current,
        profile: current.profile ? { ...current.profile, notificationPreference: preference } : null,
      }));
      return registration;
    },
    [commit],
  );

  const actions = useMemo<AppActions>(
    () => ({
      pairDemo,
      pairRemote,
      refresh,
      sendMessage,
      decideApproval,
      launchWorkflow,
      loadRunEvents,
      fetchArtifact,
      cancelRun,
      engageKillSwitch,
      addCapture,
      syncNow,
      clearQueue,
      removeQueueItem,
      unpair,
      setDemoConnectivity,
      setNotificationPreference,
    }),
    [
      addCapture,
      clearQueue,
      decideApproval,
      engageKillSwitch,
      fetchArtifact,
      launchWorkflow,
      loadRunEvents,
      pairDemo,
      pairRemote,
      refresh,
      removeQueueItem,
      cancelRun,
      sendMessage,
      setDemoConnectivity,
      setNotificationPreference,
      syncNow,
      unpair,
    ],
  );

  const value = useMemo<AppContextValue>(
    () => ({ snapshot, loading, error, clearError: () => setError(null), actions }),
    [actions, error, loading, snapshot],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider.');
  return value;
}
