import { sha256Hex } from '../src/protocol/crypto';
import { DemoNodeTransport } from '../src/protocol/demoTransport';
import { toByteArray } from 'base64-js';

describe('wired demo controller transport', () => {
  it('covers sessions, chat, runs, approvals, workflows, evidence, artifacts and cancellation', async () => {
    const transport = new DemoNodeTransport();
    const sessions = await transport.listSessions();
    expect(sessions.length).toBeGreaterThan(0);
    const sent = await transport.sendMessage(sessions[0]!.id, 'hello');
    expect(sent.delivery).toBe('sent');

    const runs = await transport.listRuns();
    const run = runs.find((entry) => entry.runId === 'run-demo-review')!;
    expect(run.status).toBe('waiting_approval');
    const approvals = await transport.listApprovals(runs);
    expect(approvals[0]?.operationSha256).toMatch(/^[a-f0-9]{64}$/);

    const events = await transport.listRunEvents(run.runId);
    const artifactEvent = events.find((event) => event.type === 'artifact_added')!;
    const artifact = await transport.fetchArtifact(run.runId, String(artifactEvent.payload.artifact_id));
    const bytes = toByteArray(artifact.contentBase64);
    expect(bytes).toHaveLength(artifact.sizeBytes);
    expect(sha256Hex(bytes)).toBe(artifact.contentSha256);

    await transport.cancelRun(run.runId);
    expect((await transport.listRuns()).find((entry) => entry.runId === run.runId)?.status).toBe('cancelled');
    const started = await transport.launchWorkflow('workflow-test-suite');
    expect(started.status).toBe('queued');
  });
});
