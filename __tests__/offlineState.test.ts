import type { AppSnapshot, QueueItem } from '../src/domain/types';
import { createDemoProfile } from '../src/protocol/demoTransport';
import { RemoteNodeTransport } from '../src/protocol/remoteTransport';
import { DeviceRevokedError, NodeUnreachableError } from '../src/protocol/transport';
import type { HttpResponse } from '../src/protocol/http';
import {
  afterRefresh,
  afterRestart,
  afterRevocation,
  automaticItems,
  chatFreshness,
  copyFreshness,
  goneOffline,
  queueAfterSending,
  heldCount,
  listFreshness,
  staleLabel,
  withQueue,
} from '../src/services/offlineState';

const session = { id: 'one', title: 'One', modelLabel: 'model', updatedAtMs: 1, unreadCount: 0 };
const run = { runId: 'run-one', status: 'running' as const, kind: 'task', createdAtMs: 1, updatedAtMs: 1, pendingApprovalCount: 0 };

function item(id: string, extra: Partial<QueueItem> = {}): QueueItem {
  return {
    id,
    payload: { kind: 'chat', sessionId: 'one', text: id },
    requiredCapability: 'chat',
    createdAtMs: 1,
    state: 'queued',
    attempts: 0,
    ...extra,
  };
}

function bubble(id: string, delivery: 'sent' | 'queued') {
  return { id, sessionId: 'one', role: 'user' as const, text: id, createdAtMs: 1, delivery };
}

function snapshot(extra: Partial<AppSnapshot> = {}): AppSnapshot {
  return {
    profile: createDemoProfile(),
    sessions: [session],
    messages: { one: [bubble('old', 'sent')] },
    runs: [run],
    approvals: [],
    workflows: [],
    captures: [],
    queue: [],
    audit: [],
    sync: { reachability: 'online', state: 'idle', lastSyncAtMs: 100, message: 'Node online' },
    freshness: { refreshedAtMs: 100, runsAtMs: 100, approvalsAtMs: 100, sessionsAtMs: 100, workflowsAtMs: 100, messagesAtMs: { one: 100 } },
    ...extra,
  };
}

describe('labels of stale views', () => {
  it('has none while the node is reachable and everything loaded', () => {
    const view = listFreshness(snapshot(), 'runs');
    expect(view).toEqual({ stale: false, asOfMs: 100 });
    expect(staleLabel(view, 'online')).toBeNull();
  });

  it('says from when every list, chat and copy is once the node is gone', () => {
    const offline = goneOffline(snapshot(), 'Offline');
    for (const view of [
      listFreshness(offline, 'runs'),
      listFreshness(offline, 'approvals'),
      listFreshness(offline, 'sessions'),
      listFreshness(offline, 'workflows'),
      chatFreshness(offline, 'one'),
      copyFreshness(offline, { value: null, asOfMs: 100, stale: false, offline: 'kept' }),
    ]) {
      expect(view).toEqual({ stale: true, asOfMs: 100 });
      expect(staleLabel(view, 'offline', 3_600_100)).toMatch(/^Saved copy from .+ \(1h ago\)\. The node is not reachable\./);
    }
    expect(staleLabel(chatFreshness(offline, 'unknown'), 'offline')).toMatch(/^Not loaded from the node yet/);
  });

  it('labels only the part that failed when the rest of a refresh worked', () => {
    const next = afterRefresh(snapshot(), { sessions: [session], messages: {}, approvals: [], workflows: [] }, 500);
    expect(listFreshness(next, 'sessions')).toEqual({ stale: false, asOfMs: 500 });
    expect(listFreshness(next, 'runs')).toEqual({ stale: true, asOfMs: 100 });
    expect(chatFreshness(next, 'one')).toEqual({ stale: true, asOfMs: 100 });
    expect(next.runs).toEqual([run]);
    expect(staleLabel(listFreshness(next, 'runs'), 'online')).toMatch(/could not be loaded again/);
  });

  it('keeps the time of the last contact when the node goes away', () => {
    expect(goneOffline(snapshot(), 'Offline').sync).toMatchObject({ reachability: 'offline', lastSyncAtMs: 100 });
  });

  it('does not believe after a restart that the node is still there', () => {
    const started = afterRestart(snapshot());
    expect(started.sync).toMatchObject({ reachability: 'unknown', lastSyncAtMs: 100 });
    expect(staleLabel(listFreshness(started, 'runs'), started.sync.reachability)).toMatch(/has not answered yet/);
  });
});

describe('work that waits', () => {
  it('is never sent by itself after the node was away', () => {
    const online = snapshot({ queue: [item('fresh')] });
    expect(automaticItems(online.queue)).toHaveLength(1);
    const back = afterRefresh(goneOffline(online, 'Offline'), { sessions: [session], messages: {} }, 500);
    expect(back.sync.reachability).toBe('online');
    expect(back.queue.map((entry) => entry.id)).toEqual(['fresh']);
    expect(automaticItems(back.queue)).toEqual([]);
    expect(heldCount(back.queue)).toBe(1);
  });

  it('is never sent by itself after a restart, nor a second time after a failure', () => {
    expect(automaticItems(afterRestart(snapshot({ queue: [item('earlier')] })).queue)).toEqual([]);
    expect(automaticItems([item('failed', { state: 'failed', attempts: 1 })])).toEqual([]);
  });

  it('waits as a whole when the node disappears while it is being sent', () => {
    const queue = [item('sent'), item('tried'), item('added-meanwhile')];
    const gone = queueAfterSending(queue, { sentIds: ['sent'], failed: [item('tried')] }, false);
    expect(gone.map((entry) => entry.id)).toEqual(['tried', 'added-meanwhile']);
    expect(automaticItems(gone)).toEqual([]);
    const present = queueAfterSending(queue, { sentIds: ['sent'], failed: [item('tried')] }, true);
    expect(automaticItems(present).map((entry) => entry.id)).toEqual(['added-meanwhile']);
  });

  it('stays visible in its chat for exactly as long as it waits', () => {
    const waiting = snapshot({
      messages: { one: [bubble('old', 'sent'), bubble('prompt', 'queued'), bubble('gone', 'queued')] },
      queue: [item('prompt', { held: true })],
    });
    const loaded = { sessions: [session], messages: { one: [bubble('old', 'sent')] } };
    expect(afterRefresh(waiting, loaded, 500).messages.one?.map((entry) => entry.id)).toEqual(['old', 'prompt']);
    expect(withQueue(waiting, []).messages.one?.map((entry) => entry.id)).toEqual(['old', 'gone']);
    expect(withQueue(waiting, []).queue).toEqual([]);
  });
});

describe('a phone that the node removed', () => {
  const profile = { ...createDemoProfile(), mode: 'remote' as const, runnerUrl: 'https://node.example' };
  const answering = (response: HttpResponse | Error) =>
    new RemoteNodeTransport(profile, 's'.repeat(32), {
      pinningMode: 'native',
      request: async () => {
        if (response instanceof Error) throw response;
        return response;
      },
    });

  it('is told apart from a node that does not answer', async () => {
    const revoked = answering({ status: 401, ok: false, body: { message: 'Remote device is revoked' } });
    await expect(revoked.checkHealth()).rejects.toBeInstanceOf(DeviceRevokedError);
    const stale = answering({ status: 401, ok: false, body: { message: 'Remote key generation is stale' } });
    await expect(stale.checkHealth()).rejects.toThrow('Remote key generation is stale');
    const silent = answering(new TypeError('Network request failed'));
    expect(await silent.checkHealth()).toBe(false);
    await expect(silent.listRunEvents('run-one')).rejects.toBeInstanceOf(NodeUnreachableError);
  });

  it('loses what it read, and keeps the pairing on screen so that the reason can be shown', () => {
    const after = afterRevocation(snapshot({ queue: [item('prompt')] }), 'removed');
    expect(after).toMatchObject({ sessions: [], messages: {}, runs: [], approvals: [], workflows: [] });
    expect(after.profile).not.toBeNull();
    expect(after.sync).toMatchObject({ reachability: 'offline', message: 'removed' });
    expect(automaticItems(after.queue)).toEqual([]);
  });
});
