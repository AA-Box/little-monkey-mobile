import { KeepResult, RemoteArtifact, RunEventSummary, SavedCopy } from '../domain/types';
import { NodeTransport, NodeUnreachableError } from '../protocol/transport';
import type { KeptCopy, OfflineCache } from '../storage/offlineCache';

interface Source<T> {
  /** Null while the node is not reachable. */
  fetch: (() => Promise<T>) | null;
  keep(value: T, asOfMs: number): Promise<KeepResult>;
  recall(): Promise<KeptCopy<T> | null>;
  /** Said when there is no node and no copy. */
  missing: string;
}

/** Reads from the node and keeps a copy, or reads the copy when no answer
 * arrives. A refusal or a failed digest check is never hidden behind a copy. */
async function readThrough<T>(source: Source<T>, now: () => number): Promise<SavedCopy<T>> {
  let unreachable: NodeUnreachableError | null = null;
  if (source.fetch) {
    try {
      const value = await source.fetch();
      const asOfMs = now();
      const offline = await source.keep(value, asOfMs).catch((): KeepResult => 'unavailable');
      return { value, asOfMs, stale: false, offline };
    } catch (error) {
      if (!(error instanceof NodeUnreachableError)) throw error;
      unreachable = error;
    }
  }
  const copy = await source.recall();
  if (!copy) throw unreachable ?? new Error(source.missing);
  return { ...copy, stale: true, offline: 'kept' };
}

/** `transport` is null while the node is not reachable. */
export function readRunEvents(
  transport: NodeTransport | null,
  cache: OfflineCache,
  runId: string,
  now: () => number = Date.now,
): Promise<SavedCopy<RunEventSummary[]>> {
  return readThrough(
    {
      fetch: transport && (() => transport.listRunEvents(runId)),
      keep: (events, asOfMs) => cache.keepEvents(runId, events, asOfMs),
      recall: () => cache.recallEvents(runId),
      missing: 'The node is not reachable, and this timeline was never opened on this phone while it was.',
    },
    now,
  );
}

export function readArtifact(
  transport: NodeTransport | null,
  cache: OfflineCache,
  runId: string,
  artifactId: string,
  now: () => number = Date.now,
): Promise<SavedCopy<RemoteArtifact>> {
  return readThrough(
    {
      fetch: transport && (() => transport.fetchArtifact(runId, artifactId)),
      keep: (artifact, asOfMs) => cache.keepArtifact(artifact, asOfMs),
      recall: () => cache.recallArtifact(runId, artifactId),
      missing: 'The node is not reachable, and this artifact is not among the copies on this phone.',
    },
    now,
  );
}
