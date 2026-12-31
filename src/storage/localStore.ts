import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppSnapshot, ChatMessage } from '../domain/types';
import { emptyFreshness } from '../services/offlineState';
import { assertSafeForOrdinaryStorage, redactForOfflineStorage } from './securityPolicy';

const STATE_KEY = 'little-monkey.mobile.state.v1';
const STORAGE_SCHEMA_VERSION = 1;

/** What is kept of the lists for reading without the node. Everything is one
 * AsyncStorage row, and Android cannot read a row of more than 2 MiB. */
export const STORED_LIST_LIMITS = {
  runs: 200,
  sessions: 200,
  sessionsWithMessages: 50,
  messagesPerSession: 200,
  messageCharacters: 512 * 1024,
} as const;

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function string(value: unknown): value is string {
  return typeof value === 'string';
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(string);
}

function validProfile(value: unknown): boolean {
  if (value === null) return true;
  // Up to 1.1.0 the app had a demo, which was saved like a computer.
  if (!record(value) || value.mode === 'demo') return false;
  const scopes = value.scopes;
  return (
    (value.protocolVersion === undefined || finiteNumber(value.protocolVersion)) &&
    string(value.alias) &&
    string(value.runnerId) &&
    string(value.runnerUrl) &&
    string(value.deviceId) &&
    string(value.certificateSha256) &&
    string(value.certificatePem) &&
    finiteNumber(value.secretGeneration) &&
    Array.isArray(value.capabilities) &&
    value.capabilities.every(string) &&
    record(scopes) &&
    stringArray(scopes.actions) &&
    stringArray(scopes.run_ids) &&
    stringArray(scopes.workspace_ids) &&
    finiteNumber(scopes.max_artifact_bytes) &&
    finiteNumber(value.nextSequence) &&
    finiteNumber(value.pairedAtMs) &&
    (value.lastSeenAtMs === undefined || finiteNumber(value.lastSeenAtMs)) &&
    ['off', 'local', 'push-ready'].includes(String(value.notificationPreference)) &&
    typeof value.allowUnpinnedDevelopmentTransport === 'boolean'
  );
}

function validSessions(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => record(item) && string(item.id) && string(item.title) && string(item.modelLabel) && finiteNumber(item.updatedAtMs) && finiteNumber(item.unreadCount));
}

function validMessages(value: unknown): boolean {
  return record(value) && Object.values(value).every((messages) =>
    Array.isArray(messages) && messages.every((message) =>
      record(message) &&
      string(message.id) &&
      string(message.sessionId) &&
      ['user', 'assistant', 'system'].includes(String(message.role)) &&
      string(message.text) &&
      finiteNumber(message.createdAtMs) &&
      ['sent', 'sending', 'queued', 'failed'].includes(String(message.delivery)),
    ),
  );
}

function validRuns(value: unknown): boolean {
  return Array.isArray(value) && value.every((run) =>
    record(run) &&
    string(run.runId) &&
    string(run.status) &&
    string(run.kind) &&
    finiteNumber(run.createdAtMs) &&
    finiteNumber(run.updatedAtMs) &&
    finiteNumber(run.pendingApprovalCount),
  );
}

function validApprovals(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) =>
    record(item) && string(item.requestId) && string(item.runId) && string(item.operationSha256) && string(item.title) && string(item.detail) && finiteNumber(item.requestedAtMs) && string(item.risk) && string(item.state),
  );
}

function validWorkflows(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) =>
    record(item) && string(item.id) && string(item.name) && string(item.summary) && Array.isArray(item.requiredCapabilities) && item.requiredCapabilities.every(string),
  );
}

function validCaptures(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) =>
    record(item) && string(item.id) && string(item.kind) && string(item.title) && finiteNumber(item.createdAtMs),
  );
}

function validQueue(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) =>
    record(item) && string(item.id) && record(item.payload) && string(item.payload.kind) && string(item.requiredCapability) && finiteNumber(item.createdAtMs) && string(item.state) && finiteNumber(item.attempts) && (item.held === undefined || typeof item.held === 'boolean'),
  );
}

function validAudit(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) =>
    record(item) && string(item.deviceId) && string(item.capability) && finiteNumber(item.timestampMs) && string(item.requestDigest) && string(item.result),
  );
}

function validSync(value: unknown): boolean {
  return record(value) && string(value.reachability) && string(value.state) && string(value.message) && (value.lastSyncAtMs === undefined || finiteNumber(value.lastSyncAtMs));
}

function validFreshness(value: unknown): boolean {
  if (!record(value) || !record(value.messagesAtMs)) return false;
  const { messagesAtMs, ...lists } = value;
  return [...Object.values(messagesAtMs), ...Object.values(lists)].every(finiteNumber);
}

function validSnapshot(value: unknown): value is AppSnapshot {
  return Boolean(
    record(value) &&
    validProfile(value.profile) &&
    validSessions(value.sessions) &&
    validMessages(value.messages) &&
    validRuns(value.runs) &&
    validApprovals(value.approvals) &&
    validWorkflows(value.workflows) &&
    validCaptures(value.captures) &&
    validQueue(value.queue) &&
    validAudit(value.audit) &&
    validSync(value.sync) &&
    validFreshness(value.freshness),
  );
}

/** The newest messages of the first sessions of the list. A session that does
 * not fit is left out completely, so that it reads as not kept instead of as
 * empty. Prompts that wait in the queue always stay: only this phone has them. */
function storedMessages(snapshot: AppSnapshot): AppSnapshot['messages'] {
  let characters: number = STORED_LIST_LIMITS.messageCharacters;
  const stored: AppSnapshot['messages'] = {};
  snapshot.sessions.slice(0, STORED_LIST_LIMITS.sessions).forEach(({ id }, position) => {
    const messages = snapshot.messages[id];
    if (!messages) return;
    const kept: ChatMessage[] = [];
    let room = position < STORED_LIST_LIMITS.sessionsWithMessages;
    let sent = 0;
    for (const message of [...messages].reverse()) {
      if (message.delivery !== 'sent') {
        kept.push(message);
        continue;
      }
      room &&= sent < STORED_LIST_LIMITS.messagesPerSession && message.text.length <= characters;
      if (!room) continue;
      characters -= message.text.length;
      sent += 1;
      kept.push(redactForOfflineStorage(message));
    }
    if (kept.length > 0 || (room && messages.length === 0)) stored[id] = kept.reverse();
  });
  return stored;
}

export interface OrdinaryStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export class LocalStore {
  /** Prepared parts by the part they were made from. A snapshot is saved after
   * every request, and most of its parts did not change since the last time. */
  private readonly prepared = new WeakMap<object, unknown>();

  constructor(private readonly store: OrdinaryStore = AsyncStorage) {}

  private once<T extends object>(source: T, prepare: (source: T) => T): T {
    const known = this.prepared.get(source);
    if (known) return known as T;
    const made = prepare(source);
    this.prepared.set(source, made);
    return made;
  }

  private bounded(snapshot: AppSnapshot): AppSnapshot {
    const messages = this.once(snapshot.messages, () => storedMessages(snapshot));
    return {
      ...snapshot,
      sessions: this.once(snapshot.sessions, (sessions) =>
        redactForOfflineStorage(sessions.slice(0, STORED_LIST_LIMITS.sessions)),
      ),
      messages,
      runs: this.once(snapshot.runs, (runs) => redactForOfflineStorage(runs.slice(0, STORED_LIST_LIMITS.runs))),
      approvals: this.once(snapshot.approvals, redactForOfflineStorage),
      workflows: this.once(snapshot.workflows, redactForOfflineStorage),
      freshness: {
        ...snapshot.freshness,
        messagesAtMs: Object.fromEntries(
          Object.entries(snapshot.freshness.messagesAtMs).filter(([sessionId]) => messages[sessionId]),
        ),
      },
    };
  }

  async load(): Promise<AppSnapshot | null> {
    const raw = await this.store.getItem(STATE_KEY);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      const candidate = record(parsed) && parsed.schemaVersion === STORAGE_SCHEMA_VERSION
        ? parsed.snapshot
        : parsed;
      // Written before the lists had times of their own.
      if (record(candidate) && candidate.freshness === undefined) candidate.freshness = emptyFreshness;
      assertSafeForOrdinaryStorage(candidate);
      if (!validSnapshot(candidate)) throw new Error('Persisted mobile state is invalid.');
      return candidate;
    } catch {
      await this.store.removeItem(STATE_KEY);
      return null;
    }
  }

  async save(snapshot: AppSnapshot): Promise<void> {
    assertSafeForOrdinaryStorage(snapshot);
    await this.store.setItem(STATE_KEY, JSON.stringify({ schemaVersion: STORAGE_SCHEMA_VERSION, snapshot: this.bounded(snapshot) }));
  }

  clear(): Promise<void> {
    return this.store.removeItem(STATE_KEY);
  }
}
