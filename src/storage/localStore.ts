import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppSnapshot } from '../domain/types';
import { assertSafeForOrdinaryStorage } from './securityPolicy';

const STATE_KEY = 'little-monkey.mobile.state.v1';
const STORAGE_SCHEMA_VERSION = 1;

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
  if (!record(value) || (value.mode !== 'demo' && value.mode !== 'remote')) return false;
  const scopes = value.scopes;
  return (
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
      ['sent', 'queued', 'failed'].includes(String(message.delivery)),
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
    record(item) && string(item.id) && record(item.payload) && string(item.payload.kind) && string(item.requiredCapability) && finiteNumber(item.createdAtMs) && string(item.state) && finiteNumber(item.attempts),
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
    validSync(value.sync),
  );
}

export interface OrdinaryStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export class LocalStore {
  constructor(private readonly store: OrdinaryStore = AsyncStorage) {}

  async load(): Promise<AppSnapshot | null> {
    const raw = await this.store.getItem(STATE_KEY);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      const candidate = record(parsed) && parsed.schemaVersion === STORAGE_SCHEMA_VERSION
        ? parsed.snapshot
        : parsed;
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
    await this.store.setItem(STATE_KEY, JSON.stringify({ schemaVersion: STORAGE_SCHEMA_VERSION, snapshot }));
  }

  clear(): Promise<void> {
    return this.store.removeItem(STATE_KEY);
  }
}
