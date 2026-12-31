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
import { PinnedHttpClient } from '../protocol/http';
import { createHttpClient } from '../protocol/nativeHttp';
import { acceptRemoteInvitation, RemoteApiError, RemoteNodeTransport } from '../protocol/remoteTransport';
import { DeviceRevokedError, NodeTransport, NodeUnreachableError, RemoteFeatureUnavailableError } from '../protocol/transport';
import { LiveReply, replyMessage } from '../services/chatRun';
import { explain } from '../services/messages';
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
  chatsToLoad,
  emptyFreshness,
  goneOffline,
  queueAfterSending,
  withMessages,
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
  /** Shows the prompt at once. Never fails: a prompt that did not arrive says so
   * in the chat. */
  sendMessage(sessionId: string, text: string): Promise<void>;
  /** Takes a prompt that did not arrive out of the chat, and returns its text. */
  takeBackMessage(sessionId: string, messageId: string): string | null;
  /** Reads one chat again. */
  loadMessages(sessionId: string): Promise<ChatMessage[]>;
  /** The next events of the run that answers a prompt, or null when this phone
   * may not see it. */
  readReply(runId: string, after: number): Promise<RunEventSummary[] | null>;
  settleReply(sessionId: string, reply: LiveReply): void;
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
  refreshing: boolean;
  error: string | null;
  clearError(): void;
  actions: AppActions;
}

/** How often the lists are read again, while the computer answers and while it
 * does not. */
const REFRESH_EVERY_MS = 60_000;
const RECONNECT_EVERY_MS = 12_000;
/** How many changed chats one refresh loads. The others load when opened. */
const CHATS_PER_REFRESH = 25;
const SAVE_AFTER_MS = 400;

const AppContext = createContext<AppContextValue | null>(null);

function id(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function requireCapability(profile: NodeProfile, capability: DeviceCapability): void {
  if (!profile.capabilities.includes(capability)) {
    throw new Error(`The computer did not allow this phone to do that (${capability.replaceAll('_', ' ')}). Pair again with a code that allows it.`);
  }
}

function normalizeError(error: unknown): string {
  return explain(error);
}

/** The chat moves to the top. A new one is listed before the node knows it. */
function withActiveSession(snapshot: AppSnapshot, sessionId: string, text: string): AppSnapshot {
  const known = snapshot.sessions.find((session) => session.id === sessionId);
  const session = {
    id: sessionId,
    title: known?.title || text.replace(/\s+/g, ' ').trim().slice(0, 80),
    modelLabel: known?.modelLabel ?? '',
    updatedAtMs: Date.now(),
    unreadCount: 0,
  };
  return { ...snapshot, sessions: [session, ...snapshot.sessions.filter((other) => other.id !== sessionId)] };
}

function changeMessages(
  snapshot: AppSnapshot,
  sessionId: string,
  change: (messages: ChatMessage[]) => ChatMessage[],
): AppSnapshot {
  return { ...snapshot, messages: { ...snapshot.messages, [sessionId]: change(snapshot.messages[sessionId] ?? []) } };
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
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const snapshotRef = useRef(snapshot);
  const refreshRef = useRef<{ running: Promise<void>; again: boolean } | null>(null);
  const transportRef = useRef<NodeTransport | null>(null);
  const syncingRef = useRef(false);
  const forcedDemoOfflineRef = useRef(false);
  const localStore = useMemo(() => new LocalStore(), []);
  const vault = useMemo(() => new CredentialVault(), []);
  const offlineCache = useMemo(() => new OfflineCache(expoOfflineFiles), []);

  const commit = useCallback((update: (current: AppSnapshot) => AppSnapshot) => {
    // At once, so that what runs next already reads the new state.
    snapshotRef.current = update(snapshotRef.current);
    setSnapshot(snapshotRef.current);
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
      );
    },
    [httpClientFactory, vault],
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
    if (loading) return;
    const save = () => void localStore.save(snapshot).catch((storageError) => setError(normalizeError(storageError)));
    const timer = setTimeout(save, SAVE_AFTER_MS);
    // The system may end the app at any time once it is in the background.
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active') save();
    });
    return () => {
      clearTimeout(timer);
      appState.remove();
    };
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

  const refreshOnce = useCallback(async () => {
    const transport = transportRef.current;
    const profile = snapshotRef.current.profile;
    if (!transport || !profile) return;
    setError(null);
    if (profile.mode === 'demo' && forcedDemoOfflineRef.current) {
      commit((current) => goneOffline(current, 'The demo computer is offline'));
      return;
    }
    // Unpairing while a refresh is on its way must not bring the data back.
    const stillPaired = () => transportRef.current === transport;
    let reachable: boolean;
    try {
      reachable = await transport.checkHealth();
    } catch (healthError) {
      if (!stillPaired()) return;
      if (healthError instanceof DeviceRevokedError) {
        await offlineCache.wipe();
        commit((current) => afterRevocation(current, healthError.message));
        return;
      }
      setError(normalizeError(healthError));
      commit((current) => goneOffline(current, normalizeError(healthError)));
      return;
    }
    if (!stillPaired()) return;
    if (!reachable) {
      commit((current) => goneOffline(current, 'The computer does not answer'));
      return;
    }

    const allowed = (capability: DeviceCapability) => profile.capabilities.includes(capability);
    const attempt = async <T,>(capability: DeviceCapability, operation: () => Promise<T>): Promise<T | undefined> => {
      if (!allowed(capability)) return undefined;
      try {
        return await operation();
      } catch (operationError) {
        if (!(operationError instanceof RemoteFeatureUnavailableError)) {
          setError(normalizeError(operationError));
        }
        return undefined;
      }
    };
    const loadedRuns = await attempt('view_runs', () => transport.listRuns());
    const runs = loadedRuns ?? snapshotRef.current.runs;
    const [sessions, loadedApprovals, workflows] = await Promise.all([
      attempt('view_sessions', () => transport.listSessions()),
      attempt('view_runs', () => transport.listApprovals(runs)),
      attempt('view_tasks', () => transport.listWorkflows()),
    ]);
    if (!stillPaired()) return;
    const old = snapshotRef.current;
    const newApprovals = (loadedApprovals ?? []).filter(
      (candidate) => !old.approvals.some((known) => known.requestId === candidate.requestId),
    );
    const completedRuns = runs.filter((candidate) => {
      const known = old.runs.find((run) => run.runId === candidate.runId);
      return known && known.status !== candidate.status && ['completed', 'failed'].includes(candidate.status);
    });
    const { load, unchanged } = chatsToLoad(old, sessions ?? [], CHATS_PER_REFRESH);
    // The lists first: they are what the person waits for.
    commit((current) => {
      const next = afterRefresh(
        current,
        {
          ...(loadedRuns ? { runs: loadedRuns } : {}),
          ...(loadedApprovals ? { approvals: loadedApprovals } : {}),
          ...(sessions ? { sessions } : {}),
          ...(workflows ? { workflows } : {}),
          messages: {},
          unchanged,
        },
        Date.now(),
      );
      return next.profile ? { ...next, profile: { ...next.profile, nextSequence: transport.nextSequence ?? next.profile.nextSequence } } : next;
    });
    if (profile.notificationPreference !== 'off') {
      await Promise.all([
        ...newApprovals.map(notifyApprovalWaiting),
        ...completedRuns.map(notifyRunCompleted),
      ]).catch(() => undefined);
    }
    for (const sessionId of load) {
      const loaded = await attempt('view_sessions', () => transport.listMessages(sessionId));
      if (!stillPaired()) return;
      if (loaded) commit((current) => withMessages(current, sessionId, loaded, Date.now()));
    }
  }, [commit, offlineCache]);

  /** One refresh at a time. Who asks during one gets the result of the next,
   * because the one that runs may have passed what they want to see. */
  const refresh = useCallback(() => {
    if (refreshRef.current) {
      refreshRef.current.again = true;
      return refreshRef.current.running;
    }
    const state = { again: false, running: Promise.resolve() };
    refreshRef.current = state;
    setRefreshing(true);
    state.running = (async () => {
      try {
        do {
          state.again = false;
          await refreshOnce();
        } while (state.again);
      } finally {
        refreshRef.current = null;
        setRefreshing(false);
      }
    })();
    return state.running;
  }, [refreshOnce]);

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
        (sessionId) => snapshotRef.current.messages[sessionId] ?? [],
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
    const timer = setInterval(() => {
      const { reachability, lastSyncAtMs = 0 } = snapshotRef.current.sync;
      if (AppState.currentState !== 'active' && AppState.currentState !== null) return;
      if (reachability !== 'online' || Date.now() - lastSyncAtMs >= REFRESH_EVERY_MS) readAgain();
    }, RECONNECT_EVERY_MS);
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
      );
      commit(() => ({
        ...initialSnapshot,
        profile: result.profile,
        sync: { reachability: 'unknown', state: 'idle', message: 'Checking node…' },
      }));
      await refresh();
      // After the first look at the computer, which must not wait for the answer.
      void configureLocalNotifications().catch(() => false);
    },
    [commit, httpClientFactory, offlineCache, refresh, vault],
  );

  const loadMessages = useCallback(
    async (sessionId: string) => {
      const transport = transportRef.current;
      if (!transport) throw new Error('Pair a computer first.');
      try {
        const loaded = await transport.listMessages(sessionId);
        if (transportRef.current === transport) {
          commit((current) => withMessages(current, sessionId, loaded, Date.now()));
        }
        return snapshotRef.current.messages[sessionId] ?? [];
      } catch (cause) {
        if (cause instanceof NodeUnreachableError && transportRef.current === transport) {
          commit((current) => goneOffline(current, 'The computer does not answer'));
        }
        throw cause;
      }
    },
    [commit],
  );

  const readReply = useCallback(async (runId: string, after: number) => {
    const transport = transportRef.current;
    const capabilities = snapshotRef.current.profile?.capabilities ?? [];
    if (!transport || !capabilities.includes('view_events')) return null;
    try {
      return await transport.listRunEvents(runId, after);
    } catch (cause) {
      if (cause instanceof RemoteFeatureUnavailableError || (cause instanceof RemoteApiError && cause.status === 403)) {
        return null;
      }
      if (cause instanceof NodeUnreachableError && transportRef.current === transport) {
        commit((current) => goneOffline(current, 'The computer does not answer'));
      }
      throw cause;
    }
  }, [commit]);

  const settleReply = useCallback(
    (sessionId: string, reply: LiveReply) =>
      commit((current) =>
        changeMessages(current, sessionId, (messages) => {
          const answer = replyMessage(sessionId, reply, Date.now());
          if (messages.some((message) => message.id === answer.id)) return messages;
          return messages.flatMap((message) => {
            if (message.id !== reply.messageId) return [message];
            const { awaitingReply: _answered, ...prompt } = message;
            return [prompt, answer];
          });
        }),
      ),
    [commit],
  );

  const sendMessage = useCallback(
    async (sessionId: string, text: string) => {
      const clean = text.trim();
      if (!clean || !snapshotRef.current.profile) return;
      // The bubble and a queue item share one id, so that the chat can show the
      // prompt as waiting for exactly as long as it waits.
      const localId = id('prompt');
      const prompt: ChatMessage = {
        id: localId,
        sessionId,
        role: 'user',
        text: clean,
        createdAtMs: Date.now(),
        delivery: 'sending',
      };
      commit((value) =>
        changeMessages(withActiveSession(value, sessionId, clean), sessionId, (messages) => [...messages, prompt]),
      );
      const change = (update: (message: ChatMessage) => ChatMessage) =>
        commit((value) =>
          changeMessages(value, sessionId, (messages) =>
            messages.map((message) => (message.id === localId ? update(message) : message)),
          ),
        );
      try {
        requireCapability(snapshotRef.current.profile, 'chat');
        // Right after the start nobody has asked the computer yet.
        if (snapshotRef.current.sync.reachability === 'unknown') await refresh();
        const transport = transportRef.current;
        const { profile, sync } = snapshotRef.current;
        if (!transport || !profile) return;
        if (sync.reachability !== 'online') {
          const queueItem: QueueItem = {
            id: localId,
            payload: { kind: 'chat', sessionId, text: clean },
            requiredCapability: 'chat',
            createdAtMs: prompt.createdAtMs,
            state: 'queued',
            attempts: 0,
            held: true,
          };
          commit((value) => ({
            ...value,
            queue: [...value.queue, queueItem],
            sync: { ...value.sync, state: 'blocked', message: 'Prompt queued · it waits for you to send it' },
          }));
          change((message) => ({ ...message, delivery: 'queued' }));
          return;
        }
        const earlier = (snapshotRef.current.messages[sessionId] ?? []).filter((message) => message.id !== localId);
        const accepted = await transport.sendMessage(sessionId, clean, earlier);
        if (transportRef.current !== transport) return;
        change(() => accepted);
        commit((value) => ({
          ...value,
          audit: prependAudit(
            {
              deviceId: profile.deviceId,
              capability: 'chat',
              timestampMs: Date.now(),
              requestDigest: sha256Hex(clean),
              result: 'accepted',
              resultId: accepted.id,
            },
            value.audit,
          ),
        }));
      } catch (cause) {
        change((message) => ({ ...message, delivery: 'failed' }));
        setError(normalizeError(cause));
        if (cause instanceof NodeUnreachableError) {
          commit((current) => goneOffline(current, 'The computer does not answer'));
        }
      }
    },
    [commit, refresh],
  );

  const takeBackMessage = useCallback(
    (sessionId: string, messageId: string) => {
      const message = snapshotRef.current.messages[sessionId]?.find((candidate) => candidate.id === messageId);
      if (!message || message.delivery === 'sent' || message.delivery === 'sending') return null;
      commit((current) => {
        const next = changeMessages(
          withQueue(current, current.queue.filter((item) => item.id !== messageId)),
          sessionId,
          (messages) => messages.filter((candidate) => candidate.id !== messageId),
        );
        // A chat without any message exists nowhere.
        return next.messages[sessionId]?.length
          ? next
          : { ...next, sessions: next.sessions.filter((session) => session.id !== sessionId) };
      });
      return message.text;
    },
    [commit],
  );

  const decideApproval = useCallback(
    async (approval: ApprovalRequest, decision: ApprovalDecision) => {
      const current = snapshotRef.current;
      if (!current.profile || !transportRef.current) throw new Error('Pair a computer first.');
      requireCapability(current.profile, 'approve');
      if (current.sync.reachability !== 'online') {
        throw new Error('The computer is not reachable. An answer is never kept for later, because the action may have changed by then.');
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
      if (!current.profile || !transportRef.current) throw new Error('Pair a computer first.');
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
      if (!current.profile) throw new Error('Pair a computer first.');
      requireCapability(current.profile, 'view_events');
      const reachable = current.sync.reachability === 'online' ? transportRef.current : null;
      return readRunEvents(reachable, offlineCache, runId);
    },
    [offlineCache],
  );

  const fetchArtifact = useCallback(
    async (runId: string, artifactId: string) => {
      const current = snapshotRef.current;
      if (!current.profile) throw new Error('Pair a computer first.');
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
      if (!current.profile || !transportRef.current) throw new Error('Pair a computer first.');
      requireCapability(current.profile, 'cancel');
      if (current.sync.reachability !== 'online') {
        throw new Error('The computer is not reachable, so the run was not stopped.');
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
    if (!current.profile || !transportRef.current) throw new Error('Pair a computer first.');
    requireCapability(current.profile, 'kill');
    if (current.sync.reachability !== 'online') {
      throw new Error('The computer is not reachable, so nothing was stopped.');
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
      if (!current.profile) throw new Error('Pair a computer first.');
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
      takeBackMessage,
      loadMessages,
      readReply,
      settleReply,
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
      loadMessages,
      loadRunEvents,
      offlineUsage,
      pairDemo,
      pairRemote,
      readReply,
      refresh,
      removeQueueItem,
      cancelRun,
      sendMessage,
      setDemoConnectivity,
      setNotificationPreference,
      settleReply,
      syncNow,
      takeBackMessage,
      unpair,
    ],
  );

  const value = useMemo<AppContextValue>(
    () => ({ snapshot, loading, refreshing, error, clearError: () => setError(null), actions }),
    [actions, error, loading, refreshing, snapshot],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider.');
  return value;
}
