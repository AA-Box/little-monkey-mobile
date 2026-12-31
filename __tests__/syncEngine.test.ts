import { createDemoProfile, DemoNodeTransport } from '../src/protocol/demoTransport';
import { flushQueue } from '../src/services/syncEngine';
import type { QueueItem } from '../src/domain/types';

function queueItems(): QueueItem[] {
  return [
    {
      id: 'queue-chat',
      payload: { kind: 'chat', sessionId: 'session-roadmap', text: 'queued prompt' },
      requiredCapability: 'chat',
      createdAtMs: 1,
      state: 'queued',
      attempts: 0,
    },
    {
      id: 'queue-workflow',
      payload: { kind: 'workflow', workflowId: 'workflow-test-suite' },
      requiredCapability: 'run_workflows',
      createdAtMs: 2,
      state: 'queued',
      attempts: 0,
    },
    {
      id: 'queue-capture',
      payload: {
        kind: 'capture',
        capture: { id: 'capture-one', kind: 'text', title: 'Note', text: 'body', createdAtMs: 3 },
      },
      requiredCapability: 'capture',
      createdAtMs: 3,
      state: 'queued',
      attempts: 0,
    },
  ];
}

describe('offline queue synchronization', () => {
  it('does not execute anything while unreachable', async () => {
    const items = queueItems();
    const result = await flushQueue(items, false, createDemoProfile().capabilities, new DemoNodeTransport());
    expect(result.sentIds).toEqual([]);
    expect(result.failed).toEqual(items);
    expect(result.blockedReason).toMatch(/not reachable/i);
  });

  it('executes each granted item once when reachable', async () => {
    const result = await flushQueue(queueItems(), true, createDemoProfile().capabilities, new DemoNodeTransport());
    expect(result.sentIds).toEqual(['queue-chat', 'queue-workflow', 'queue-capture']);
    expect(result.failed).toEqual([]);
  });

  it('fails closed when a queued capability was revoked', async () => {
    const result = await flushQueue(queueItems(), true, ['view_runs'], new DemoNodeTransport());
    expect(result.sentIds).toEqual([]);
    expect(result.failed).toHaveLength(3);
    expect(result.failed.every((item) => item.state === 'failed' && item.attempts === 1)).toBe(true);
  });
});
