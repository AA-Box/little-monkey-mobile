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
}

function waitingMessages(snapshot: AppSnapshot, sessionId: string): ChatMessage[] {
  const waiting = new Set(snapshot.queue.map((item) => item.id));
  return (snapshot.messages[sessionId] ?? []).filter(
    (message) => message.delivery !== 'sent' && waiting.has(message.id),
  );
}

/** Takes over what the node returned. A part that failed keeps its old content
 * and its old time, so that its view is labelled stale. */
export function afterRefresh(snapshot: AppSnapshot, result: RefreshResult, nowMs: number): AppSnapshot {
  const sessions = result.sessions ?? snapshot.sessions;
  const messages: AppSnapshot['messages'] = {};
  const messagesAtMs: Record<string, number> = {};
  for (const session of sessions) {
    const loaded = result.messages[session.id];
    messages[session.id] = loaded
      ? [...loaded, ...waitingMessages(snapshot, session.id)]
      : snapshot.messages[session.id] ?? [];
    const asOfMs = loaded ? nowMs : snapshot.freshness.messagesAtMs[session.id];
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
