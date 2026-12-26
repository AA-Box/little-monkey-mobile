import { toByteArray } from 'base64-js';
import { KeepResult, RemoteArtifact, RunEventSummary } from '../domain/types';
import { verifiedArtifactBytes } from '../protocol/artifacts';
import { sha256Hex } from '../protocol/crypto';
import type { OfflineFiles } from './offlineFiles';
import {
  assertSafeForOrdinaryStorage,
  containsCredentialText,
  redactForOfflineStorage,
} from './securityPolicy';

const INDEX_NAME = 'index.json';
const CACHE_SCHEMA_VERSION = 1;
const MIB = 1024 * 1024;

export interface OfflineCacheLimits {
  /** All copies together. The least recently viewed ones make room. */
  totalBytes: number;
  /** One copy. A larger one stays readable only while the node answers. */
  entryBytes: number;
  entries: number;
}

export const OFFLINE_CACHE_LIMITS: OfflineCacheLimits = {
  totalBytes: 32 * MIB,
  entryBytes: 8 * MIB,
  entries: 200,
};

type EntryKind = 'events' | 'artifact';

interface IndexEntry {
  name: string;
  kind: EntryKind;
  runId: string;
  artifactId: string | null;
  bytes: number;
  fetchedAtMs: number;
  viewedAtMs: number;
}

export interface KeptCopy<T> {
  value: T;
  asOfMs: number;
}

export interface OfflineUsage {
  bytes: number;
  entries: number;
  limitBytes: number;
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function utf8Length(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    // Each half of a surrogate pair counts two of its four bytes.
    bytes += unit < 0x80 ? 1 : unit < 0x800 || (unit >= 0xd800 && unit <= 0xdfff) ? 2 : 3;
  }
  return bytes;
}

function entryName(kind: EntryKind, runId: string, artifactId: string | null): string {
  return `${kind}-${sha256Hex(JSON.stringify([runId, artifactId])).slice(0, 40)}.json`;
}

function validIndexEntry(value: unknown): value is IndexEntry {
  return (
    record(value) &&
    (value.kind === 'events' || value.kind === 'artifact') &&
    typeof value.runId === 'string' &&
    (value.kind === 'events' ? value.artifactId === null : typeof value.artifactId === 'string') &&
    value.name === entryName(value.kind, value.runId, value.artifactId as string | null) &&
    count(value.bytes) &&
    count(value.fetchedAtMs) &&
    count(value.viewedAtMs)
  );
}

function validEvents(value: unknown, runId: string): value is RunEventSummary[] {
  return (
    Array.isArray(value) &&
    value.every(
      (event) =>
        record(event) &&
        event.runId === runId &&
        count(event.sequence) &&
        count(event.occurredAtMs) &&
        typeof event.type === 'string' &&
        record(event.payload),
    )
  );
}

function validArtifact(value: unknown, runId: string, artifactId: string): value is RemoteArtifact {
  if (
    !record(value) ||
    value.runId !== runId ||
    value.artifactId !== artifactId ||
    typeof value.name !== 'string' ||
    typeof value.mediaType !== 'string' ||
    typeof value.contentSha256 !== 'string' ||
    typeof value.contentBase64 !== 'string' ||
    !count(value.sizeBytes)
  ) {
    return false;
  }
  verifiedArtifactBytes(value as unknown as RemoteArtifact);
  return true;
}

function holdsCredential(artifact: RemoteArtifact): boolean {
  if (!artifact.mediaType.startsWith('text/') && !artifact.mediaType.includes('json')) return false;
  return containsCredentialText(new TextDecoder().decode(toByteArray(artifact.contentBase64)));
}

/**
 * Event timelines and artifacts that were opened on this phone, kept so that
 * they can be read again without the node.
 *
 * It belongs to one pairing: opening it for another device id, or closing it,
 * deletes every copy. All work runs in order, so a copy that arrives after
 * `close` finds the cache closed and is not written.
 */
export class OfflineCache {
  private owner: string | null = null;
  private entries: IndexEntry[] = [];
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly files: OfflineFiles,
    private readonly limits: OfflineCacheLimits = OFFLINE_CACHE_LIMITS,
    private readonly now: () => number = Date.now,
  ) {}

  open(owner: string): Promise<void> {
    return this.inOrder(async () => {
      this.owner = owner;
      this.entries = [];
      const saved = await this.readIndex(owner);
      if (!saved) {
        await this.files.clear();
        return;
      }
      this.entries = saved;
      const known = new Set([INDEX_NAME, ...saved.map((entry) => entry.name)]);
      for (const name of await this.files.list()) {
        if (!known.has(name)) await this.files.remove(name);
      }
      await this.makeRoom(0);
      await this.writeIndex();
    });
  }

  /** Deletes every copy; the pairing goes on and may keep new ones. */
  wipe(): Promise<void> {
    return this.inOrder(() => this.deleteAll());
  }

  /** Deletes every copy and accepts no more until the next `open`. */
  close(): Promise<void> {
    return this.inOrder(async () => {
      this.owner = null;
      await this.deleteAll();
    });
  }

  usage(): OfflineUsage {
    return {
      bytes: this.entries.reduce((sum, entry) => sum + entry.bytes, 0),
      entries: this.entries.length,
      limitBytes: this.limits.totalBytes,
    };
  }

  keepEvents(runId: string, events: RunEventSummary[], fetchedAtMs: number): Promise<KeepResult> {
    return this.keep('events', runId, null, redactForOfflineStorage(events), fetchedAtMs);
  }

  async keepArtifact(artifact: RemoteArtifact, fetchedAtMs: number): Promise<KeepResult> {
    // The digest covers the exact bytes, so an artifact is kept whole or not at all.
    if (artifact.contentBase64.length > this.limits.entryBytes) return 'too_large';
    if (holdsCredential(artifact)) return 'credential';
    return this.keep('artifact', artifact.runId, artifact.artifactId, artifact, fetchedAtMs);
  }

  recallEvents(runId: string): Promise<KeptCopy<RunEventSummary[]> | null> {
    return this.recall('events', runId, null, (payload): payload is RunEventSummary[] =>
      validEvents(payload, runId),
    );
  }

  recallArtifact(runId: string, artifactId: string): Promise<KeptCopy<RemoteArtifact> | null> {
    return this.recall('artifact', runId, artifactId, (payload): payload is RemoteArtifact =>
      validArtifact(payload, runId, artifactId),
    );
  }

  private inOrder<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation);
    this.tail = result.catch(() => undefined);
    return result;
  }

  private keep(
    kind: EntryKind,
    runId: string,
    artifactId: string | null,
    payload: unknown,
    fetchedAtMs: number,
  ): Promise<KeepResult> {
    return this.inOrder(async () => {
      if (!this.owner) return 'unavailable';
      assertSafeForOrdinaryStorage(payload);
      const text = JSON.stringify({
        schemaVersion: CACHE_SCHEMA_VERSION,
        owner: this.owner,
        kind,
        runId,
        artifactId,
        fetchedAtMs,
        payload,
      });
      const bytes = utf8Length(text);
      if (bytes > this.limits.entryBytes || bytes > this.limits.totalBytes) return 'too_large';
      const name = entryName(kind, runId, artifactId);
      await this.forget(name);
      await this.makeRoom(bytes);
      await this.files.write(name, text);
      this.entries.push({ name, kind, runId, artifactId, bytes, fetchedAtMs, viewedAtMs: this.now() });
      await this.writeIndex();
      return 'kept';
    });
  }

  private recall<T>(
    kind: EntryKind,
    runId: string,
    artifactId: string | null,
    valid: (payload: unknown) => payload is T,
  ): Promise<KeptCopy<T> | null> {
    return this.inOrder(async () => {
      const entry = this.entries.find((candidate) => candidate.name === entryName(kind, runId, artifactId));
      if (!entry) return null;
      const payload = this.validPayload(await this.files.read(entry.name), entry, valid);
      if (payload === null) {
        await this.forget(entry.name);
        await this.writeIndex();
        return null;
      }
      entry.viewedAtMs = this.now();
      await this.writeIndex();
      return { value: payload, asOfMs: entry.fetchedAtMs };
    });
  }

  private validPayload<T>(
    text: string | null,
    entry: IndexEntry,
    valid: (payload: unknown) => payload is T,
  ): T | null {
    if (text === null) return null;
    try {
      const saved: unknown = JSON.parse(text);
      if (
        !record(saved) ||
        saved.schemaVersion !== CACHE_SCHEMA_VERSION ||
        saved.owner !== this.owner ||
        saved.kind !== entry.kind ||
        saved.runId !== entry.runId ||
        saved.artifactId !== entry.artifactId ||
        saved.fetchedAtMs !== entry.fetchedAtMs
      ) {
        return null;
      }
      assertSafeForOrdinaryStorage(saved.payload);
      return valid(saved.payload) ? saved.payload : null;
    } catch {
      return null;
    }
  }

  private async readIndex(owner: string): Promise<IndexEntry[] | null> {
    try {
      const text = await this.files.read(INDEX_NAME);
      const saved: unknown = text === null ? null : JSON.parse(text);
      return record(saved) &&
        saved.schemaVersion === CACHE_SCHEMA_VERSION &&
        saved.owner === owner &&
        Array.isArray(saved.entries) &&
        saved.entries.every(validIndexEntry) &&
        new Set(saved.entries.map((entry) => entry.name)).size === saved.entries.length
        ? saved.entries
        : null;
    } catch {
      return null;
    }
  }

  private writeIndex(): Promise<void> {
    return this.files.write(
      INDEX_NAME,
      JSON.stringify({ schemaVersion: CACHE_SCHEMA_VERSION, owner: this.owner, entries: this.entries }),
    );
  }

  private async makeRoom(incomingBytes: number): Promise<void> {
    const incoming = incomingBytes > 0 ? 1 : 0;
    while (
      this.entries.length > 0 &&
      (this.usage().bytes + incomingBytes > this.limits.totalBytes ||
        this.entries.length + incoming > this.limits.entries)
    ) {
      const oldest = this.entries.reduce((left, right) => (right.viewedAtMs < left.viewedAtMs ? right : left));
      await this.forget(oldest.name);
    }
  }

  private async forget(name: string): Promise<void> {
    if (!this.entries.some((entry) => entry.name === name)) return;
    await this.files.remove(name);
    this.entries = this.entries.filter((entry) => entry.name !== name);
  }

  private async deleteAll(): Promise<void> {
    this.entries = [];
    await this.files.clear();
  }
}
