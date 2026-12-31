import type { NodeProfile } from '../src/domain/types';
import { bytesToUrlSafeBase64, signCanonicalRequest } from '../src/protocol/crypto';
import { createDemoProfile } from '../src/protocol/demoTransport';
import type { HttpRequest, HttpResponse, PinnedHttpClient } from '../src/protocol/http';
import { acceptRemoteInvitation, RemoteApiError, RemoteNodeTransport } from '../src/protocol/remoteTransport';
import { NodeUnreachableError } from '../src/protocol/transport';

const SECRET = 's'.repeat(43);

/** Checks a request in the way and in the order in which the node does it
 * (`daemon/remote/api.rs`, `store.rs`), and answers it. */
class Node implements PinnedHttpClient {
  readonly pinningMode = 'native' as const;
  readonly seen: string[] = [];
  lastSequence = 0;
  running = 0;
  mostAtOnce = 0;
  answer: (path: string, body: string) => Partial<HttpResponse> = () => ({ body: {} });

  constructor(private readonly protocol: number) {}

  async request(request: HttpRequest): Promise<HttpResponse> {
    this.running += 1;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.running);
    // The longer a path, the sooner it arrives: requests overtake each other.
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, 40 - request.url.length / 2)));
    this.running -= 1;
    const path = request.url.replace('https://node.example', '');
    const header = (name: string) => request.headers![`x-little-monkey-${name}`]!;
    const refuse = (status: number, message: string) => ({ status, ok: false, body: { message, status: 'error' } });
    const sequence = Number(header('sequence'));
    const signed = signCanonicalRequest(
      SECRET,
      {
        protocolVersion: this.protocol,
        deviceId: header('device'),
        secretGeneration: Number(header('key-generation')),
        sequence,
        timestampMs: Number(header('timestamp-ms')),
        nonce: header('nonce'),
      },
      request.method,
      path,
      request.body ?? '',
    );
    if (signed !== header('signature')) return refuse(401, 'Remote request signature is invalid');
    if (sequence <= this.lastSequence) return refuse(409, 'Remote request sequence was already passed');
    this.lastSequence = sequence;
    this.seen.push(`${request.method} ${path}`);
    return { status: 200, ok: true, body: {}, ...this.answer(path, request.body ?? '') };
  }
}

function transport(node: Node, change: Partial<NodeProfile> = {}): RemoteNodeTransport {
  const profile = { ...createDemoProfile(), mode: 'remote' as const, runnerUrl: 'https://node.example', protocolVersion: 2, ...change };
  return new RemoteNodeTransport(profile, SECRET, node);
}

describe('requests to a node', () => {
  it('arrive in the order of their numbers, however many are asked for at once', async () => {
    const node = new Node(2);
    const phone = transport(node);
    await Promise.all([phone.listRuns(), phone.listSessions(), phone.listWorkflows(), phone.listMessages('a-rather-long-name-of-a-chat'), phone.listRuns()]);
    expect(node.seen).toHaveLength(5);
    expect(node.mostAtOnce).toBe(1);
  });

  it('are signed for the version of the pairing, also of one from before version 2', async () => {
    const { protocolVersion: _none, ...older } = { ...createDemoProfile(), runnerUrl: 'https://node.example', protocolVersion: 0 };
    await expect(new RemoteNodeTransport(older, SECRET, new Node(1)).listRuns()).resolves.toEqual([]);
    await expect(transport(new Node(2)).listRuns()).resolves.toEqual([]);
    await expect(transport(new Node(2), { protocolVersion: 1 }).listRuns()).rejects.toThrow(/signature/);
  });

  it('go on when the node saw a higher number than this phone remembers', async () => {
    const node = new Node(2);
    node.lastSequence = Date.now() + 60_000;
    const phone = transport(node);
    await expect(phone.sendMessage('one', 'Hello')).resolves.toMatchObject({ text: 'Hello', awaitingReply: true });
    expect(node.seen).toHaveLength(1);
    await phone.listRuns();
    expect(node.seen).toHaveLength(2);
  });

  it('do not stop the next one when one fails', async () => {
    const node = new Node(2);
    node.answer = (path) => (path.includes('sessions') ? { status: 500, ok: false, body: { message: 'broken' } } : { body: { runs: [] } });
    const phone = transport(node);
    const [sessions, runs] = await Promise.allSettled([phone.listSessions(), phone.listRuns()]);
    expect(sessions).toMatchObject({ status: 'rejected', reason: expect.any(RemoteApiError) });
    expect(runs).toEqual({ status: 'fulfilled', value: [] });
  });

  it('tell a node that is not there from one that refuses', async () => {
    const node = new Node(2);
    node.answer = () => ({ status: 403, ok: false, body: { message: 'Remote scope does not permit this' } });
    await expect(transport(node).checkHealth()).resolves.toBe(true);
    const silent: PinnedHttpClient = { pinningMode: 'native', request: () => Promise.reject(new Error('Connection refused')) };
    const gone = new RemoteNodeTransport({ ...createDemoProfile(), runnerUrl: 'https://node.example' }, SECRET, silent);
    await expect(gone.checkHealth()).resolves.toBe(false);
    await expect(gone.listRuns()).rejects.toBeInstanceOf(NodeUnreachableError);
  });
});

describe('what a node returns', () => {
  it('is read to the end when a run has more events than one answer holds', async () => {
    const node = new Node(2);
    node.answer = (path) => {
      const after = Number(/after=(\d+)/.exec(path)![1]);
      const events = Array.from({ length: Math.min(1_000, 2_300 - after) }, (_, index) => ({ sequence: after + index + 1, occurred_at_ms: 1, event: { type: 'model_delta', payload: {} } }));
      return { body: { events } };
    };
    expect(await transport(node).listRunEvents('run')).toHaveLength(2_300);
    expect(node.seen).toHaveLength(3);
  });

  it('shows a chat without what the phone sent along for the model', async () => {
    const node = new Node(2);
    let body = '';
    node.answer = (path, sent) => {
      if (sent) body = JSON.parse(sent).text;
      return path.endsWith('/sessions')
        ? { body: { sessions: [{ id: 'one', title: 'A long prompt\n… (truncated for durable event)', updated_at_ms: 1 }] } }
        : { body: { messages: [{ id: 'm', role: 'user', text: body, task_state: 'queued', created_at_ms: 1 }], message: { id: 'm' } } };
    };
    const phone = transport(node);
    await phone.sendMessage('one', 'And now?', [{ id: 'a', sessionId: 'one', role: 'user', text: 'Before', createdAtMs: 1, delivery: 'sent' }]);
    expect(body).toContain('User: Before');
    expect(await phone.listMessages('one')).toMatchObject([{ text: 'And now?', awaitingReply: true }]);
    expect((await phone.listSessions())[0]!.title).toBe('A long prompt…');
  });

  it('leaves out approvals that expired or whose run is over', async () => {
    const node = new Node(2);
    const approval = (id: string, expires: number) => ({ request_id: id, tool_name: 'write_file', operation_sha256: 'a'.repeat(64), expires_at_ms: expires });
    node.answer = (path) => (path.endsWith('approvals') ? { body: { approvals: [approval('open', Date.now() + 60_000), approval('expired', 1)] } } : { body: { events: [] } });
    const run = { runId: 'run', status: 'waiting_approval' as const, kind: 'task', createdAtMs: 1, updatedAtMs: 1, pendingApprovalCount: 2 };
    const listed = await transport(node).listApprovals([run, { ...run, runId: 'over', status: 'failed' }]);
    expect(listed.map(({ requestId, runId }) => [requestId, runId])).toEqual([['open', 'run']]);
  });
});

it('pairs in the version of the code', async () => {
  for (const version of [1, 2]) {
    let sent: { protocol_version?: number } = {};
    const client: PinnedHttpClient = {
      pinningMode: 'native',
      request: async (request) => {
        sent = JSON.parse(request.body!);
        return {
          status: 201,
          ok: true,
          body: {
            protocol_version: version, runner_id: 'runner-example', device_id: 'device-one', secret_generation: 1, device_secret: SECRET,
            scopes: { actions: ['view_runs'], run_ids: [], workspace_ids: ['home'], max_artifact_bytes: 1024 }, capabilities: ['view_runs'],
          },
        };
      },
    };
    const fields = { v: version, r: 'runner-example', u: 'https://node.example', p: 'pair-one', t: 't'.repeat(43), f: 'ab'.repeat(32), e: Date.now() + 60_000 };
    const code = `littlemonkey://pair/${bytesToUrlSafeBase64(new TextEncoder().encode(JSON.stringify(fields)))}`;
    const { profile } = await acceptRemoteInvitation(code, 'Computer', 'Phone', client, false);
    expect(sent.protocol_version).toBe(version);
    expect(profile.protocolVersion).toBe(version);
  }
});
