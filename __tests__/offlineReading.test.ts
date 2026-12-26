import { fromByteArray } from 'base64-js';
import type { RemoteArtifact, RunEventSummary } from '../src/domain/types';
import { sha256Hex } from '../src/protocol/crypto';
import { DemoNodeTransport } from '../src/protocol/demoTransport';
import { DeviceRevokedError, NodeUnreachableError } from '../src/protocol/transport';
import { RemoteApiError } from '../src/protocol/remoteTransport';
import { readArtifact, readRunEvents } from '../src/services/offlineReader';
import { OfflineCache, OFFLINE_CACHE_LIMITS } from '../src/storage/offlineCache';
import type { OfflineFiles } from '../src/storage/offlineFiles';

class MemoryFiles implements OfflineFiles {
  readonly files = new Map<string, string>();
  async read(name: string) { return this.files.get(name) ?? null; }
  async write(name: string, text: string) { this.files.set(name, text); }
  async remove(name: string) { this.files.delete(name); }
  async list() { return [...this.files.keys()]; }
  async clear() { this.files.clear(); }
  copyName(kind: 'events' | 'artifact') {
    return [...this.files.keys()].find((name) => name.startsWith(kind))!;
  }
}

function events(runId: string, detail = 'started'): RunEventSummary[] {
  return [{ runId, sequence: 1, occurredAtMs: 5, type: 'started', payload: { detail } }];
}

function artifact(runId: string, artifactId: string, content: string, mediaType = 'text/plain'): RemoteArtifact {
  const bytes = new TextEncoder().encode(content);
  return {
    artifactId,
    runId,
    name: `${artifactId}.txt`,
    mediaType,
    contentSha256: sha256Hex(bytes),
    sizeBytes: bytes.length,
    contentBase64: fromByteArray(bytes),
  };
}

async function opened(files = new MemoryFiles(), limits = OFFLINE_CACHE_LIMITS) {
  let clock = 1_000;
  const cache = new OfflineCache(files, limits, () => (clock += 1));
  await cache.open('device-one');
  return { cache, files };
}

describe('offline copies on this phone', () => {
  it('survives a restart with the time at which the node returned it', async () => {
    const { cache, files } = await opened();
    expect(await cache.keepEvents('run-one', events('run-one'), 77)).toBe('kept');
    expect(await cache.keepArtifact(artifact('run-one', 'report', 'done'), 78)).toBe('kept');
    const { cache: restarted } = await opened(files);
    expect(await restarted.recallEvents('run-one')).toEqual({ value: events('run-one'), asOfMs: 77 });
    expect((await restarted.recallArtifact('run-one', 'report'))?.asOfMs).toBe(78);
    expect(await restarted.recallEvents('run-two')).toBeNull();
  });

  it('stays inside its size and drops what was not opened for the longest time', async () => {
    const limits = { totalBytes: 1_200, entryBytes: 1_000, entries: 10 };
    const { cache, files } = await opened(new MemoryFiles(), limits);
    await cache.keepEvents('run-a', events('run-a', 'a'.repeat(300)), 1);
    await cache.keepEvents('run-b', events('run-b', 'b'.repeat(300)), 2);
    await cache.recallEvents('run-a');
    await cache.keepEvents('run-c', events('run-c', 'c'.repeat(300)), 3);
    expect(await cache.recallEvents('run-b')).toBeNull();
    expect(await cache.recallEvents('run-a')).not.toBeNull();
    expect(await cache.recallEvents('run-c')).not.toBeNull();
    const stored = [...files.files].filter(([name]) => name !== 'index.json');
    expect(stored).toHaveLength(2);
    expect(cache.usage().bytes).toBe(stored.reduce((sum, [, text]) => sum + new TextEncoder().encode(text).length, 0));
    expect(cache.usage().bytes).toBeLessThanOrEqual(limits.totalBytes);
  });

  it('counts bytes, not characters, and refuses a copy that is too large', async () => {
    const { cache } = await opened(new MemoryFiles(), { totalBytes: 5_000, entryBytes: 900, entries: 10 });
    expect(await cache.keepEvents('run-a', events('run-a', '猿'.repeat(300)), 1)).toBe('too_large');
    expect(await cache.keepEvents('run-b', events('run-b', '🐒'.repeat(100)), 1)).toBe('kept');
    expect(cache.usage().entries).toBe(1);
  });

  it('limits the number of copies as well', async () => {
    const { cache } = await opened(new MemoryFiles(), { totalBytes: 50_000, entryBytes: 5_000, entries: 2 });
    for (const run of ['run-a', 'run-b', 'run-c']) await cache.keepEvents(run, events(run), 1);
    expect(cache.usage().entries).toBe(2);
    expect(await cache.recallEvents('run-a')).toBeNull();
  });

  it('writes no credential: fields are left out, and an artifact that holds one is not kept', async () => {
    const { cache, files } = await opened();
    const secret = `sk-${'z'.repeat(30)}`;
    await cache.keepEvents('run-one', [
      { runId: 'run-one', sequence: 1, occurredAtMs: 5, type: 'tool', payload: { api_key: secret, detail: `curl ${secret}` } },
    ], 1);
    expect(await cache.keepArtifact(artifact('run-one', 'env', `KEY=${secret}`), 1)).toBe('credential');
    const everything = [...files.files.values()].join('\n');
    expect(everything).not.toContain('zzzz');
    expect(everything).not.toContain(fromByteArray(new TextEncoder().encode(`KEY=${secret}`)));
  });

  it.each([
    ['broken JSON', () => '{'],
    ['another run', (text: string) => text.replaceAll('run-one', 'run-two')],
    ['another pairing', (text: string) => text.replace('device-one', 'device-two')],
    ['another time', (text: string) => text.replace('"fetchedAtMs":1', '"fetchedAtMs":2')],
    ['a wrong shape', (text: string) => text.replace('"sequence":1', '"sequence":"1"')],
    ['a secret field', (text: string) => text.replace('"detail"', '"device_secret"')],
  ])('does not show a timeline with %s, and deletes it', async (_label, damage) => {
    const { cache, files } = await opened();
    await cache.keepEvents('run-one', events('run-one'), 1);
    const name = files.copyName('events');
    files.files.set(name, damage(files.files.get(name)!));
    expect(await cache.recallEvents('run-one')).toBeNull();
    expect(files.files.has(name)).toBe(false);
    expect(cache.usage().entries).toBe(0);
  });

  it('checks the digest of an artifact again when it is read', async () => {
    const { cache, files } = await opened();
    await cache.keepArtifact(artifact('run-one', 'report', 'all good'), 1);
    const name = files.copyName('artifact');
    const forged = fromByteArray(new TextEncoder().encode('all evil'));
    files.files.set(name, files.files.get(name)!.replace(/"contentBase64":"[^"]+"/, `"contentBase64":"${forged}"`));
    expect(await cache.recallArtifact('run-one', 'report')).toBeNull();
    expect(files.files.has(name)).toBe(false);
  });

  it('starts empty when the index is damaged, and removes files the index does not know', async () => {
    const { cache, files } = await opened();
    await cache.keepEvents('run-one', events('run-one'), 1);
    files.files.set('events-orphan.json', '{}');
    await opened(files);
    expect(files.files.has('events-orphan.json')).toBe(false);
    files.files.set('index.json', '{"schemaVersion":1,"owner":"device-one","entries":[{"name":"../state"}]}');
    const { cache: restarted } = await opened(files);
    expect(await restarted.recallEvents('run-one')).toBeNull();
    expect([...files.files.keys()]).toEqual([]);
  });

  it('deletes everything when the phone is unpaired, also what is still on its way', async () => {
    const { cache, files } = await opened();
    await cache.keepEvents('run-one', events('run-one'), 1);
    const early = cache.keepEvents('run-two', events('run-two'), 1);
    const closing = cache.close();
    const late = cache.keepEvents('run-three', events('run-three'), 1);
    await Promise.all([early, closing]);
    expect(await late).toBe('unavailable');
    expect(files.files.size).toBe(0);
  });

  it('does not carry copies over to another pairing', async () => {
    const { cache, files } = await opened();
    await cache.keepEvents('run-one', events('run-one'), 1);
    await cache.open('device-two');
    expect(await cache.recallEvents('run-one')).toBeNull();
    expect(files.copyName('events')).toBeUndefined();
  });
});

describe('reading with and without the node', () => {
  class Node extends DemoNodeTransport {
    failure: Error | null = null;
    override async listRunEvents(runId: string) {
      if (this.failure) throw this.failure;
      return super.listRunEvents(runId);
    }
    override async fetchArtifact(runId: string, artifactId: string) {
      if (this.failure) throw this.failure;
      return super.fetchArtifact(runId, artifactId);
    }
  }
  const run = 'run-demo-review';
  const report = 'artifact-demo-report';

  it('returns the current answer and keeps it, then the copy with its own time', async () => {
    const { cache } = await opened();
    const node = new Node();
    const live = await readRunEvents(node, cache, run, () => 50);
    expect(live).toMatchObject({ stale: false, asOfMs: 50, offline: 'kept' });
    expect(await readRunEvents(null, cache, run, () => 90)).toEqual({ ...live, stale: true });
    const file = await readArtifact(node, cache, run, report, () => 60);
    expect(await readArtifact(null, cache, run, report)).toEqual({ ...file, stale: true });
  });

  it('uses the copy when a node that seemed reachable does not answer', async () => {
    const { cache } = await opened();
    const node = new Node();
    await readRunEvents(node, cache, run, () => 50);
    node.failure = new NodeUnreachableError('Network request failed');
    expect(await readRunEvents(node, cache, run)).toMatchObject({ stale: true, asOfMs: 50 });
    await expect(readArtifact(node, cache, run, report)).rejects.toBe(node.failure);
  });

  it.each([
    new RemoteApiError(403, 'Run is outside the scope'),
    new DeviceRevokedError(),
    new Error('Remote artifact failed end-to-end digest verification.'),
  ])('shows "$message" instead of hiding it behind a copy', async (failure) => {
    const { cache } = await opened();
    const node = new Node();
    await readArtifact(node, cache, run, report);
    node.failure = failure;
    await expect(readArtifact(node, cache, run, report)).rejects.toBe(failure);
  });

  it('says so when there is neither a node nor a copy', async () => {
    const { cache } = await opened();
    await expect(readRunEvents(null, cache, run)).rejects.toThrow(/never opened on this phone/);
    await expect(readArtifact(null, cache, run, report)).rejects.toThrow(/not among the copies/);
  });

  it('still shows the answer when it cannot be kept', async () => {
    const files = new MemoryFiles();
    const { cache } = await opened(files);
    files.write = async () => { throw new Error('disk full'); };
    expect(await readRunEvents(new Node(), cache, run)).toMatchObject({ stale: false, offline: 'unavailable' });
  });
});
