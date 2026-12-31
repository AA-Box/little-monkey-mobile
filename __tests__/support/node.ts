import { fromByteArray } from 'base64-js';
import type { NodeProfile, RemoteArtifact, RunEventSummary } from '../../src/domain/types';
import { sha256Hex } from '../../src/protocol/crypto';
import type { NodeTransport } from '../../src/protocol/transport';

export const RUN_ID = 'run-review';
export const ARTIFACT_ID = 'artifact-report';

const REPORT = new TextEncoder().encode('Review evidence is read-only.\n');

/** A phone that is paired and may do everything the app has a screen for. */
export function pairedProfile(): NodeProfile {
  return {
    alias: 'Workstation',
    runnerId: 'runner-one',
    runnerUrl: 'https://node.example',
    deviceId: 'device-one',
    certificateSha256: 'd'.repeat(64),
    certificatePem: '',
    secretGeneration: 1,
    scopes: {
      actions: ['view_runs', 'view_events', 'read_artifacts', 'approve', 'cancel'],
      run_ids: [RUN_ID],
      workspace_ids: ['workspace-one'],
      max_artifact_bytes: 8 * 1024 * 1024,
    },
    capabilities: ['view_sessions', 'chat', 'view_tasks', 'view_runs', 'view_events', 'read_artifacts', 'approve', 'cancel', 'run_workflows', 'capture'],
    nextSequence: 1,
    pairedAtMs: 1,
    lastSeenAtMs: 1,
    notificationPreference: 'local',
    allowUnpinnedDevelopmentTransport: false,
  };
}

/** A node that accepts everything, and has one run with one artifact. */
export class FakeNode implements NodeTransport {
  async checkHealth() { return true; }
  async listSessions() { return []; }
  async listMessages() { return []; }
  async sendMessage(sessionId: string, text: string) {
    return { id: 'message-one', sessionId, role: 'user' as const, text, createdAtMs: 1, delivery: 'sent' as const };
  }
  async listRuns() { return []; }
  async listRunEvents(runId: string): Promise<RunEventSummary[]> {
    return [{ runId, sequence: 1, occurredAtMs: 1, type: 'started', payload: { engine_id: 'engine' } }];
  }
  async fetchArtifact(runId: string, artifactId: string): Promise<RemoteArtifact> {
    return {
      artifactId,
      runId,
      name: 'report.txt',
      mediaType: 'text/plain',
      contentSha256: sha256Hex(REPORT),
      sizeBytes: REPORT.length,
      contentBase64: fromByteArray(REPORT),
    };
  }
  async cancelRun() {}
  async engageKillSwitch() {}
  async listApprovals() { return []; }
  async decideApproval() {}
  async listWorkflows() { return []; }
  async launchWorkflow(workflowId: string) {
    return { runId: `run-of-${workflowId}`, status: 'queued' as const, kind: 'workflow', createdAtMs: 1, updatedAtMs: 1, pendingApprovalCount: 0 };
  }
  async sendCapture(capture: { id: string }) { return { captureId: capture.id }; }
  async revokeDevice() {}
}
