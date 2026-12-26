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
  SavedCopy,
} from '../domain/types';
import { sha256Hex } from '../protocol/crypto';
import { createDemoProfile, DemoNodeTransport } from '../protocol/demoTransport';
import { CertificateMismatchError, PinnedHttpClient } from '../protocol/http';
import { createHttpClient } from '../protocol/nativeHttp';
import { acceptRemoteInvitation, RemoteNodeTransport } from '../protocol/remoteTransport';
import { DeviceRevokedError, NodeTransport, RemoteFeatureUnavailableError } from '../protocol/transport';
import {
  configureLocalNotifications,
  ExpoPushRegistrationAdapter,
  PushRegistration,
  notifyApprovalWaiting,
  notifyRunCompleted,
} from '../services/notifications';
import { readArtifact, readRunEvents } from '../services/offlineReader';
import {
  afterRefresh,
  afterRestart,
  afterRevocation,
  automaticItems,
  emptyFreshness,
  goneOffline,
  queueAfterSending,
  withQueue,
} from '../services/offlineState';
import { flushQueue } from '../services/syncEngine';
import { CredentialVault } from '../storage/credentialVault';
import { LocalStore } from '../storage/localStore';
import { OfflineCache, OfflineUsage } from '../storage/offlineCache';
import { expoOfflineFiles } from '../storage/offlineFiles';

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
  freshness: emptyFreshness,
};

type HttpClientFactory = (allowUnpinnedDevelopmentTransport: boolean) => PinnedHttpClient;

interface AppActions {
  pairDemo(): Promise<void>;
  pairRemote(input: {
    pairingCode: string;
    alias: string;
    deviceName: string;
    allowUnpinnedDevelopmentTransport: boolean;
  }): Promise<void>;
  refresh(): Promise<void>;
  sendMessage(sessionId: string, text: string): Promise<void>;
  decideApproval(approval: ApprovalRequest, decision: ApprovalDecision): Promise<void>;
  launchWorkflow(workflowId: string): Promise<void>;
  loadRunEvents(runId: string): Promise<SavedCopy<RunEventSummary[]>>;
  fetchArtifact(runId: string, artifactId: string): Promise<SavedCopy<RemoteArtifact>>;
  offlineUsage(): OfflineUsage;
  deleteOfflineCopies(): Promise<void>;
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
  httpClientFactory = createHttpClient,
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
  const offlineCache = useMemo(() => new OfflineCache(expoOfflineFiles), []);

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
      const hydrated = afterRestart(saved ?? initialSnapshot);
      snapshotRef.current = hydrated;
      setSnapshot(hydrated);
      // Without a pairing nothing may be left to read, whatever an interrupted
      // unpairing missed.
      await (hydrated.profile
        ? offlineCache.open(hydrated.profile.deviceId)
        : offlineCache.close()
      ).catch((cacheError) => setError(normalizeError(cacheError)));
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
  }, [buildTransport, localStore, offlineCache]);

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
        commit((current) =>
          goneOffline(current, current.queue.length > 0 ? 'Offline · queued work is held locally' : 'Offline'),
        );
      }
    });
  }, [commit]);

  const refresh = useCallback(async () => {
    const transport = transportRef.current;
    const profile = snapshotRef.current.profile;
    if (!transport || !profile) return;
    setError(null);
    if (profile.mode === 'demo' && forcedDemoOfflineRef.current) {
      commit((current) => goneOffline(current, 'Demo node is offline'));
      return;
    }
    // Unpairing while a refresh is on its way must not bring the data back.
    const stillPaired = () => transportRef.current === transport;
    let reachable: boolean;
    try {
      reachable = await transport.checkHealth();
    } catch (healthError) {
      if (!stillPaired()) return;
      if (healthError instanceof CertificateMismatchError) {
        setError(healthError.message);
        commit((current) => goneOffline(current, healthError.message));
        return;
      }
      if (!(healthError instanceof DeviceRevokedError)) throw healthError;
      await offlineCache.wipe();
      commit((current) => afterRevocation(current, healthError.message));
      return;
    }
    if (!stillPaired()) return;
    if (!reachable) {
      commit((current) => goneOffline(current, 'Node unreachable · no queued action was executed'));
      return;
    }

    const attempt = async <T,>(operation: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await operation();
      } catch (operationError) {
        if (!(operationError instanceof RemoteFeatureUnavailableError)) {
          setError(normalizeError(operationError));
        }
        return undefined;
      }
    };
    const loadedRuns = await attempt(() => transport.listRuns());
    const runs = loadedRuns ?? snapshotRef.current.runs;
    const [sessions, loadedApprovals, workflows] = await Promise.all([
      attempt(() => transport.listSessions()),
      attempt(() => transport.listApprovals(runs)),
      attempt(() => transport.listWorkflows()),
    ]);
    const messages: Record<string, ChatMessage[]> = {};
    await Promise.all(
      (sessions ?? snapshotRef.current.sessions).map(async (session) => {
        const loaded = await attempt(() => transport.listMessages(session.id));
        if (loaded) messages[session.id] = loaded;
      }),
    );
    if (!stillPaired()) return;
    const old = snapshotRef.current;
    const newApprovals = (loadedApprovals ?? []).filter(
      (candidate) => !old.approvals.some((known) => known.requestId === candidate.requestId),
    );
    const completedRuns = runs.filter((candidate) => {
      const known = old.runs.find((run) => run.runId === candidate.runId);
      return known && known.status !== candidate.status && ['completed', 'failed'].includes(candidate.status);
    });
    const result = {
      ...(loadedRuns ? { runs: loadedRuns } : {}),
      ...(loadedApprovals ? { approvals: loadedApprovals } : {}),
      ...(sessions ? { sessions } : {}),
      ...(workflows ? { workflows } : {}),
      messages,
    };
    const refreshedAtMs = Date.now();
    commit((current) => afterRefresh(current, result, refreshedAtMs));
    if (profile.notificationPreference !== 'off') {
      await Promise.all([
        ...newApprovals.map(notifyApprovalWaiting),
        ...completedRuns.map(notifyRunCompleted),
      ]).catch(() => undefined);
    }
  }, [commit, offlineCache]);

  /** Sends the queue. Without a tap only work that was queued while the node
   * was reachable goes out; held work waits until the person sends it. */
  const flush = useCallback(async (requested: boolean) => {
    if (syncingRef.current) return;
    const transport = transportRef.current;
    const current = snapshotRef.current;
    const items = requested ? current.queue : automaticItems(current.queue);
    if (!transport || !current.profile || items.length === 0) return;
    syncingRef.current = true;
    commit((value) => ({
      ...value,
      sync: { ...value.sync, state: 'syncing', message: 'Synchronizing queued work…' },
    }));
    try {
      const reachable =
        !(current.profile.mode === 'demo' && forcedDemoOfflineRef.current) &&
        (await transport.checkHealth().catch((cause: unknown) => {
          setError(normalizeError(cause));
          return false;
        }));
      const result = await flushQueue(
        items,
        reachable,
        current.profile.capabilities,
        transport,
      );
      const sent = new Set(result.sentIds);
      if (transportRef.current !== transport) return;
      const audit = items.map((item) => ({
        deviceId: current.profile!.deviceId,
        capability: item.requiredCapability,
        timestampMs: Date.now(),
        requestDigest: sha256Hex(JSON.stringify(item.payload)),
        result: sent.has(item.id) ? ('accepted' as const) : reachable ? ('failed' as const) : ('queued' as const),
        ...(sent.has(item.id) ? { resultId: item.id } : {}),
      }));
      commit((value) => ({
        ...value,
        queue: queueAfterSending(value.queue, result, reachable),
        audit: [...audit, ...value.audit].slice(0, 100),
        sync: {
          ...value.sync,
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

  const syncNow = useCallback(() => flush(true), [flush]);

  useEffect(() => {
    if (
      !loading &&
      snapshot.profile &&
      snapshot.sync.reachability === 'online' &&
      automaticItems(snapshot.queue).length > 0
    ) {
      void flush(false).catch((cause) => setError(normalizeError(cause)));
    }
  }, [flush, loading, snapshot.profile, snapshot.queue, snapshot.sync.reachability]);

  const pairedDeviceId = snapshot.profile?.deviceId ?? null;
  useEffect(() => {
    if (loading || !pairedDeviceId) return;
    // Reads only. Work that waits is sent by the effect above when it was
    // queued with the node present, and by the person in every other case.
    const readAgain = () => {
      void refresh().catch((cause) => setError(normalizeError(cause)));
    };
    readAgain();
    const timer = setInterval(readAgain, 60_000);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') readAgain();
    });
    const network = NetInfo.addEventListener((state) => {
      if (state.isConnected === true) readAgain();
    });
    return () => {
      clearInterval(timer);
      appState.remove();
      network();
    };
  }, [loading, pairedDeviceId, refresh]);

  const pairDemo = useCallback(async () => {
    const profile = createDemoProfile();
    await offlineCache.open(profile.deviceId).catch((cause) => setError(normalizeError(cause)));
    transportRef.current = new DemoNodeTransport();
    forcedDemoOfflineRef.current = false;
    commit(() => ({
      ...initialSnapshot,
      profile,
      sync: { reachability: 'online', state: 'idle', message: 'Demo node online' },
    }));
    await configureLocalNotifications().catch(() => false);
    await refresh();
  }, [commit, offlineCache, refresh]);

  const pairRemote = useCallback(
    async (input: {
      pairingCode: string;
      alias: string;
      deviceName: string;
      allowUnpinnedDevelopmentTransport: boolean;
    }) => {
      setError(null);
      const client = httpClientFactory(input.allowUnpinnedDevelopmentTransport);
      const result = await acceptRemoteInvitation(
        input.pairingCode,
        input.alias,
        input.deviceName,
        client,
        input.allowUnpinnedDevelopmentTransport,
      );
      await vault.saveDeviceSecret(result.accepted.device_id, result.accepted.device_secret);
      await offlineCache.open(result.accepted.device_id).catch((cause) => setError(normalizeError(cause)));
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
    [commit, httpClientFactory, offlineCache, refresh, vault],
  );

  const sendMessage = useCallback(
    async (sessionId: string, text: string) => {
      const current = snapshotRef.current;
      if (!current.profile || !transportRef.current) throw new Error('Pair a node first.');
      requireCapability(current.profile, 'chat');
      const clean = text.trim();
      if (!clean) return;
      if (current.sync.reachability !== 'online') {
        // The bubble and its queue item share one id, so that the chat can show
        // the prompt as waiting for exactly as long as it waits.
        const queueId = id('queue');
        const queuedMessage: ChatMessage = {
          id: queueId,
          sessionId,
          role: 'user',
          text: clean,
          createdAtMs: Date.now(),
          delivery: 'queued',
        };
        const queueItem: QueueItem = {
          id: queueId,
          payload: { kind: 'chat', sessionId, text: clean },
          requiredCapability: 'chat',
          createdAtMs: Date.now(),
          state: 'queued',
          attempts: 0,
          held: true,
        };
        commit((value) => ({
          ...value,
          messages: {
            ...value.messages,
            [sessionId]: [...(value.messages[sessionId] ?? []), queuedMessage],
          },
          queue: [...value.queue, queueItem],
          sync: { ...value.sync, state: 'blocked', message: 'Prompt queued · it waits for you to send it' },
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
          held: true,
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

  const loadRunEvents = useCallback(
    async (runId: string) => {
      const current = snapshotRef.current;
      if (!current.profile) throw new Error('Pair a node first.');
      requireCapability(current.profile, 'view_events');
      const reachable = current.sync.reachability === 'online' ? transportRef.current : null;
      return readRunEvents(reachable, offlineCache, runId);
    },
    [offlineCache],
  );

  const fetchArtifact = useCallback(
    async (runId: string, artifactId: string) => {
      const current = snapshotRef.current;
      if (!current.profile) throw new Error('Pair a node first.');
      requireCapability(current.profile, 'read_artifacts');
      const reachable = current.sync.reachability === 'online' ? transportRef.current : null;
      return readArtifact(reachable, offlineCache, runId, artifactId);
    },
    [offlineCache],
  );

  const offlineUsage = useCallback(() => offlineCache.usage(), [offlineCache]);
  const deleteOfflineCopies = useCallback(() => offlineCache.wipe(), [offlineCache]);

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
        held: current.sync.reachability !== 'online',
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
              : 'Capture saved on this phone · it waits for you to send it',
        },
      }));
    },
    [commit],
  );

  const clearQueue = useCallback(
    () =>
      commit((current) => ({
        ...withQueue(current, []),
        sync: { ...current.sync, state: 'idle', message: 'Queued work cleared' },
      })),
    [commit],
  );

  const removeQueueItem = useCallback(
    (queueId: string) =>
      commit((current) => withQueue(current, current.queue.filter((item) => item.id !== queueId))),
    [commit],
  );

  const unpair = useCallback(async () => {
    const current = snapshotRef.current;
    let remoteRevoked = current.profile?.mode !== 'remote';
    const warnings: string[] = [];
    if (transportRef.current && current.sync.reachability === 'online') {
      try {
        await transportRef.current.revokeDevice();
        remoteRevoked = true;
      } catch (cause) {
        warnings.push(`The local credential was deleted, but the node did not confirm remote revocation (${normalizeError(cause)}). Revoke device ${current.profile?.deviceId ?? 'unknown'} from the node before treating it as removed.`);
      }
    } else if (current.profile?.mode === 'remote') {
      warnings.push(`The local credential was deleted while offline. Revoke device ${current.profile.deviceId} from the node before treating it as removed.`);
    }
    // First, so that nothing which is still on its way can be written again.
    transportRef.current = null;
    // Copies that cannot be deleted now must not keep the credential here too.
    await offlineCache.close().catch((cause: unknown) => {
      warnings.push(`Saved copies could not be deleted (${normalizeError(cause)}). The app deletes them when it starts the next time.`);
    });
    if (current.profile?.mode === 'remote') {
      await vault.removeDeviceSecret(current.profile.deviceId);
    }
    await localStore.clear();
    commit(() => initialSnapshot);
    if (warnings.length > 0) setError(warnings.join(' '));
    return { remoteRevoked };
  }, [commit, localStore, offlineCache, vault]);

  const setDemoConnectivity = useCallback(
    (online: boolean) => {
      if (snapshotRef.current.profile?.mode !== 'demo') return;
      forcedDemoOfflineRef.current = !online;
      if (!online) {
        commit((current) => goneOffline(current, 'Demo node offline · work stays local'));
        return;
      }
      void refresh().catch((cause) => setError(normalizeError(cause)));
    },
    [commit, refresh],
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
      offlineUsage,
      deleteOfflineCopies,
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
      deleteOfflineCopies,
      engageKillSwitch,
      fetchArtifact,
      launchWorkflow,
      loadRunEvents,
      offlineUsage,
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
