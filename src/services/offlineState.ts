import {
  AppSnapshot,
  ApprovalRequest,
  ChatMessage,
  ListFreshness,
  QueueItem,
  RunSummary,
  SavedCopy,
  SavedWorkflow,
  SessionSummary,
  SyncSnapshot,
} from '../domain/types';

export const emptyFreshness: ListFreshness = { messagesAtMs: {} };

export interface ViewFreshness {
  stale: boolean;
  /** When the node last confirmed what is shown, or null when it never did. */
  asOfMs: number | null;
}

export type ListKind = 'runs' | 'approvals' | 'sessions' | 'workflows';

const LIST_TIME = {
  runs: 'runsAtMs',
  approvals: 'approvalsAtMs',
  sessions: 'sessionsAtMs',
  workflows: 'workflowsAtMs',
} as const satisfies Record<ListKind, keyof ListFreshness>;

function freshnessOf(snapshot: AppSnapshot, asOfMs: number | undefined): ViewFreshness {
  const { refreshedAtMs } = snapshot.freshness;
  const confirmed = asOfMs !== undefined && refreshedAtMs !== undefined && asOfMs >= refreshedAtMs;
  return { stale: snapshot.sync.reachability !== 'online' || !confirmed, asOfMs: asOfMs ?? null };
}

export function listFreshness(snapshot: AppSnapshot, kind: ListKind): ViewFreshness {
  return freshnessOf(snapshot, snapshot.freshness[LIST_TIME[kind]]);
}

export function chatFreshness(snapshot: AppSnapshot, sessionId: string): ViewFreshness {
  return freshnessOf(snapshot, snapshot.freshness.messagesAtMs[sessionId]);
}

/** A timeline or artifact that is on screen turns stale when the node goes away. */
export function copyFreshness(snapshot: AppSnapshot, copy: SavedCopy<unknown>): ViewFreshness {
  return { stale: copy.stale || snapshot.sync.reachability !== 'online', asOfMs: copy.asOfMs };
}

export function relativeTime(value: number | undefined, nowMs = Date.now()): string {
  if (!value) return 'never';
  const seconds = Math.max(0, Math.round((nowMs - value) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 48 * 3600) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86_400)}d ago`;
}

/** The sentence every stale view carries. Null while the view is current. */
export function staleLabel(
  view: ViewFreshness,
  reachability: SyncSnapshot['reachability'],
  nowMs = Date.now(),
): string | null {
  if (!view.stale) return null;
  const reason =
    reachability === 'online'
      ? 'The node answers, but this could not be loaded again.'
      : reachability === 'offline'
        ? 'The node is not reachable.'
        : 'The node has not answered yet.';
  if (view.asOfMs === null) return `Not loaded from the node yet. ${reason}`;
  return `Saved copy from ${new Date(view.asOfMs).toLocaleString()} (${relativeTime(view.asOfMs, nowMs)}). ${reason} It may have changed since.`;
}

function hold(queue: QueueItem[]): QueueItem[] {
  return queue.some((item) => !item.held) ? queue.map((item) => ({ ...item, held: true })) : queue;
}

/** What may be sent without another tap: only work queued while the node was
 * reachable, and only its first attempt. */
export function automaticItems(queue: QueueItem[]): QueueItem[] {
  return queue.filter((item) => !item.held && item.state === 'queued');
}

/** The queue after an attempt to send it. What did not arrive is never tried
 * again without a tap. If the node was not there, that includes what was added
 * during the attempt. */
export function queueAfterSending(
  queue: QueueItem[],
  result: { sentIds: string[]; failed: QueueItem[] },
  reachable: boolean,
): QueueItem[] {
  const sent = new Set(result.sentIds);
  const failed = new Map(result.failed.map((item) => [item.id, { ...item, held: true }]));
  const remaining = queue.filter((item) => !sent.has(item.id)).map((item) => failed.get(item.id) ?? item);
  return reachable ? remaining : hold(remaining);
}

export function heldCount(queue: QueueItem[]): number {
  return queue.filter((item) => item.held).length;
}

/** The node went away. The time of the last contact stays, and everything in
 * the queue now waits for the person. */
export function goneOffline(snapshot: AppSnapshot, message: string): AppSnapshot {
  return {
    ...snapshot,
    queue: hold(snapshot.queue),
    sync: {
      ...snapshot.sync,
      reachability: 'offline',
      state: snapshot.queue.length > 0 ? 'blocked' : 'idle',
      message,
    },
  };
}

/** A saved snapshot says how things were when the app was closed. Nothing in it
 * proves that the node is reachable now, and its queue is work of an earlier
 * session. */
export function afterRestart(snapshot: AppSnapshot): AppSnapshot {
  if (!snapshot.profile) return snapshot;
  return {
    ...snapshot,
    // Nobody knows whether a prompt arrived that was on its way when the app
    // ended. If it did, the next answer of the node takes this copy away.
    messages: Object.fromEntries(
      Object.entries(snapshot.messages).map(([sessionId, messages]) => [
        sessionId,
        messages.map((message) => (message.delivery === 'sending' ? { ...message, delivery: 'failed' as const } : message)),
      ]),
    ),
    queue: hold(snapshot.queue),
    sync: { ...snapshot.sync, reachability: 'unknown', state: 'idle', message: 'Checking node…' },
  };
}

/** Each part that the node returned; a part that failed to load is absent. */
export interface RefreshResult {
  runs?: RunSummary[];
  approvals?: ApprovalRequest[];
  sessions?: SessionSummary[];
  workflows?: SavedWorkflow[];
  messages: Record<string, ChatMessage[]>;
  /** Chats that did not change since they were loaded. */
  unchanged?: ReadonlySet<string>;
}

/** The time by which the node dates a prompt may differ this much from ours. */
const CLOCK_DIFFERENCE_MS = 5 * 60_000;

function waitingMessages(snapshot: AppSnapshot, sessionId: string, loaded: ChatMessage[]): ChatMessage[] {
  const waiting = new Set(snapshot.queue.map((item) => item.id));
  return (snapshot.messages[sessionId] ?? []).filter((message) => {
    if (message.delivery === 'queued') return waiting.has(message.id);
    if (message.delivery === 'sent') return false;
    // The answer to a request can get lost after the prompt arrived.
    return !loaded.some(
      (known) =>
        known.role === 'user' &&
        known.text === message.text &&
        known.createdAtMs >= message.createdAtMs - CLOCK_DIFFERENCE_MS,
    );
  });
}

/** What the node returned for a chat, with what only this phone knows of it. */
function mergedMessages(snapshot: AppSnapshot, sessionId: string, loaded: ChatMessage[]): ChatMessage[] {
  const present = new Set(loaded.map((message) => message.id));
  const answers = new Map(
    (snapshot.messages[sessionId] ?? [])
      .filter((message) => message.fromRun && !present.has(message.id))
      .map((message) => [message.id, message]),
  );
  const merged = loaded.flatMap((message) => {
    const answer = answers.get(`${message.id}-reply`);
    if (!answer) return [message];
    const { awaitingReply: _answered, ...prompt } = message;
    return [prompt, answer];
  });
  return [...merged, ...waitingMessages(snapshot, sessionId, loaded)];
}

/** Chats that so far exist only on this phone, because their first prompt has
 * not arrived. */
function localSessions(snapshot: AppSnapshot, sessions: SessionSummary[]): SessionSummary[] {
  const present = new Set(sessions.map((session) => session.id));
  return snapshot.sessions.filter(
    (session) =>
      !present.has(session.id) &&
      (snapshot.messages[session.id] ?? []).some((message) => message.delivery !== 'sent'),
  );
}

/** Takes over what the node returned. A part that failed keeps its old content
 * and its old time, so that its view is labelled stale. */
export function afterRefresh(snapshot: AppSnapshot, result: RefreshResult, nowMs: number): AppSnapshot {
  const sessions = result.sessions
    ? [...localSessions(snapshot, result.sessions), ...result.sessions]
    : snapshot.sessions;
  const messages: AppSnapshot['messages'] = {};
  const messagesAtMs: Record<string, number> = {};
  for (const session of sessions) {
    const loaded = result.messages[session.id];
    const known = snapshot.messages[session.id];
    if (loaded) messages[session.id] = mergedMessages(snapshot, session.id, loaded);
    else if (known) messages[session.id] = known;
    const asOfMs = loaded || result.unchanged?.has(session.id) ? nowMs : snapshot.freshness.messagesAtMs[session.id];
    if (asOfMs !== undefined) messagesAtMs[session.id] = asOfMs;
  }
  return {
    ...snapshot,
    sessions,
    messages,
    runs: result.runs ?? snapshot.runs,
    approvals: result.approvals ?? snapshot.approvals,
    workflows: result.workflows ?? snapshot.workflows,
    profile: snapshot.profile ? { ...snapshot.profile, lastSeenAtMs: nowMs } : null,
    sync: { reachability: 'online', state: 'idle', lastSyncAtMs: nowMs, message: 'Node online' },
    freshness: {
      ...snapshot.freshness,
      ...(result.runs ? { runsAtMs: nowMs } : {}),
      ...(result.approvals ? { approvalsAtMs: nowMs } : {}),
      ...(result.sessions ? { sessionsAtMs: nowMs } : {}),
      ...(result.workflows ? { workflowsAtMs: nowMs } : {}),
      refreshedAtMs: nowMs,
      messagesAtMs,
    },
  };
}

/** Takes over the messages of one chat. */
export function withMessages(snapshot: AppSnapshot, sessionId: string, loaded: ChatMessage[], nowMs: number): AppSnapshot {
  return {
    ...snapshot,
    messages: { ...snapshot.messages, [sessionId]: mergedMessages(snapshot, sessionId, loaded) },
    freshness: {
      ...snapshot.freshness,
      messagesAtMs: { ...snapshot.freshness.messagesAtMs, [sessionId]: nowMs },
    },
  };
}

/** The chats that have to be loaded again after the list of chats was, and
 * those that are as they were when they were loaded. */
export function chatsToLoad(snapshot: AppSnapshot, sessions: SessionSummary[], most: number): {
  load: string[];
  unchanged: Set<string>;
} {
  const before = new Map(snapshot.sessions.map((session) => [session.id, session.updatedAtMs]));
  const { refreshedAtMs, messagesAtMs } = snapshot.freshness;
  const unchanged = new Set(
    sessions
      .filter(({ id, updatedAtMs }) => {
        const messages = snapshot.messages[id];
        const asOfMs = messagesAtMs[id];
        return (
          messages !== undefined &&
          before.get(id) === updatedAtMs &&
          asOfMs !== undefined &&
          refreshedAtMs !== undefined &&
          asOfMs >= refreshedAtMs &&
          !messages.some((message) => message.awaitingReply)
        );
      })
      .map(({ id }) => id),
  );
  return { load: sessions.map(({ id }) => id).filter((id) => !unchanged.has(id)).slice(0, most), unchanged };
}

/** The message bubbles of queue items that no longer exist are taken away with
 * them, so that a chat never shows a prompt as waiting that will not be sent. */
export function withQueue(snapshot: AppSnapshot, queue: QueueItem[]): AppSnapshot {
  const remaining = new Set(queue.map((item) => item.id));
  const removed = new Set(snapshot.queue.map((item) => item.id).filter((id) => !remaining.has(id)));
  return {
    ...snapshot,
    queue,
    messages: Object.fromEntries(
      Object.entries(snapshot.messages).map(([sessionId, messages]) => [
        sessionId,
        messages.some((message) => removed.has(message.id))
          ? messages.filter((message) => !removed.has(message.id))
          : messages,
      ]),
    ),
  };
}

/** The node removed this phone: what was read through the pairing is dropped.
 * The profile stays, so that the person sees why and can unpair. */
export function afterRevocation(snapshot: AppSnapshot, message: string): AppSnapshot {
  return goneOffline(
    {
      ...snapshot,
      sessions: [],
      messages: {},
      runs: [],
      approvals: [],
      workflows: [],
      freshness: emptyFreshness,
    },
    message,
  );
}
