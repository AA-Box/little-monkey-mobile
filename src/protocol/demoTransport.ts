import {
  ApprovalDecision,
  ApprovalRequest,
  CaptureDraft,
  ChatMessage,
  NodeProfile,
  RemoteArtifact,
  RunEventSummary,
  RunSummary,
  SavedWorkflow,
  SessionSummary,
} from '../domain/types';
import { fromByteArray } from 'base64-js';
import { sha256Hex } from './crypto';
import { NodeTransport } from './transport';

const BASE_TIME = 1_783_948_800_000;

export function createDemoProfile(): NodeProfile {
  return {
    mode: 'demo',
    alias: 'Studio Mac · Demo',
    runnerId: 'demo-runner',
    runnerUrl: 'demo://local',
    deviceId: 'demo-mobile-device',
    certificateSha256: 'd'.repeat(64),
    certificatePem: 'DEMO ONLY',
    secretGeneration: 1,
    scopes: {
      actions: ['view_runs', 'view_events', 'read_artifacts', 'approve', 'cancel'],
      run_ids: ['run-demo-review', 'run-demo-index'],
      workspace_ids: ['workspace-demo'],
      max_artifact_bytes: 8 * 1024 * 1024,
    },
    capabilities: [
      'view_sessions',
      'chat',
      'view_tasks',
      'view_runs',
      'view_events',
      'read_artifacts',
      'approve',
      'cancel',
      'run_workflows',
      'capture',
    ],
    nextSequence: 1,
    pairedAtMs: BASE_TIME,
    lastSeenAtMs: BASE_TIME,
    notificationPreference: 'local',
    allowUnpinnedDevelopmentTransport: false,
  };
}

export class DemoNodeTransport implements NodeTransport {
  readonly mode = 'demo' as const;
  private counter = 20;
  private sessions: SessionSummary[] = [
    {
      id: 'session-roadmap',
      title: 'Roadmap implementation',
      modelLabel: 'Local Qwen 3',
      updatedAtMs: BASE_TIME - 4 * 60_000,
      unreadCount: 1,
    },
    {
      id: 'session-release',
      title: 'Release checklist',
      modelLabel: 'Node default',
      updatedAtMs: BASE_TIME - 42 * 60_000,
      unreadCount: 0,
    },
  ];
  private messages: Record<string, ChatMessage[]> = {
    'session-roadmap': [
      {
        id: 'message-1',
        sessionId: 'session-roadmap',
        role: 'user',
        text: 'Summarize what still needs an approval.',
        createdAtMs: BASE_TIME - 8 * 60_000,
        delivery: 'sent',
      },
      {
        id: 'message-2',
        sessionId: 'session-roadmap',
        role: 'assistant',
        text: 'One file-write request is waiting. The operation digest is pinned to the approval card.',
        createdAtMs: BASE_TIME - 7 * 60_000,
        delivery: 'sent',
      },
    ],
    'session-release': [],
  };
  private runs: RunSummary[] = [
    {
      runId: 'run-demo-review',
      status: 'waiting_approval',
      kind: 'workflow',
      createdAtMs: BASE_TIME - 15 * 60_000,
      updatedAtMs: BASE_TIME - 3 * 60_000,
      workspaceId: 'workspace-demo',
      modelLabel: 'Local Qwen 3',
      pendingApprovalCount: 1,
    },
    {
      runId: 'run-demo-index',
      status: 'completed',
      kind: 'task',
      createdAtMs: BASE_TIME - 90 * 60_000,
      updatedAtMs: BASE_TIME - 61 * 60_000,
      workspaceId: 'workspace-demo',
      modelLabel: 'Local Llama 3.2',
      pendingApprovalCount: 0,
    },
  ];
  private approvals: ApprovalRequest[] = [
    {
      requestId: 'approval-demo-1',
      runId: 'run-demo-review',
      operationSha256: 'a81925d67a4ddb7c78e54783cf234ec6c403798875d469779f57e51b58372f55',
      title: 'Write release notes',
      detail: 'Create RELEASE_NOTES.md inside workspace-demo. No shell command is included.',
      requestedAtMs: BASE_TIME - 3 * 60_000,
      risk: 'medium',
      state: 'pending',
    },
  ];
  private workflows: SavedWorkflow[] = [
    {
      id: 'workflow-daily-triage',
      name: 'Daily triage',
      summary: 'Review queued tasks and prepare a read-only priority digest.',
      requiredCapabilities: ['run_workflows'],
    },
    {
      id: 'workflow-test-suite',
      name: 'Run validation',
      summary: 'Start the saved build, lint, and test workflow on the paired node.',
      requiredCapabilities: ['run_workflows'],
      lastRunAtMs: BASE_TIME - 86_400_000,
    },
  ];
  private runEvents: Record<string, RunEventSummary[]> = {
    'run-demo-review': [
      {
        runId: 'run-demo-review',
        sequence: 1,
        occurredAtMs: BASE_TIME - 15 * 60_000,
        type: 'started',
        payload: { engine_id: 'demo-engine' },
      },
      {
        runId: 'run-demo-review',
        sequence: 2,
        occurredAtMs: BASE_TIME - 3 * 60_000,
        type: 'artifact_added',
        payload: {
          artifact_id: 'artifact-demo-report',
          name: 'review-report.txt',
          media_type: 'text/plain',
          content_sha256: 'b'.repeat(64),
          size_bytes: 34,
        },
      },
    ],
  };

  async checkHealth(): Promise<boolean> {
    return true;
  }

  async listSessions(): Promise<SessionSummary[]> {
    return structuredClone(this.sessions);
  }

  async listMessages(sessionId: string): Promise<ChatMessage[]> {
    return structuredClone(this.messages[sessionId] ?? []);
  }

  async sendMessage(sessionId: string, text: string): Promise<ChatMessage> {
    const message: ChatMessage = {
      id: `demo-message-${this.counter++}`,
      sessionId,
      role: 'user',
      text,
      createdAtMs: BASE_TIME + this.counter * 1000,
      delivery: 'sent',
    };
    this.messages[sessionId] = [...(this.messages[sessionId] ?? []), message];
    this.sessions = this.sessions.map((session) =>
      session.id === sessionId ? { ...session, updatedAtMs: message.createdAtMs } : session,
    );
    return structuredClone(message);
  }

  async listRuns(): Promise<RunSummary[]> {
    return structuredClone(this.runs);
  }

  async listRunEvents(runId: string): Promise<RunEventSummary[]> {
    return structuredClone(this.runEvents[runId] ?? []);
  }

  async fetchArtifact(runId: string, artifactId: string): Promise<RemoteArtifact> {
    if (runId !== 'run-demo-review' || artifactId !== 'artifact-demo-report') {
      throw new Error('Demo artifact was not found.');
    }
    const content = 'Demo review evidence is read-only.\n';
    const bytes = new TextEncoder().encode(content);
    return {
      artifactId,
      runId,
      name: 'review-report.txt',
      mediaType: 'text/plain',
      contentSha256: sha256Hex(bytes),
      sizeBytes: bytes.length,
      contentBase64: fromByteArray(bytes),
    };
  }

  async cancelRun(runId: string): Promise<void> {
    this.runs = this.runs.map((run) =>
      run.runId === runId ? { ...run, status: 'cancelled', updatedAtMs: BASE_TIME + this.counter++ * 1000 } : run,
    );
  }

  async engageKillSwitch(): Promise<void> {
    this.runs = this.runs.map((run) =>
      run.status === 'running' || run.status === 'queued' || run.status === 'waiting_approval'
        ? { ...run, status: 'cancelled', pendingApprovalCount: 0 }
        : run,
    );
  }

  async listApprovals(_runs: RunSummary[]): Promise<ApprovalRequest[]> {
    return structuredClone(this.approvals.filter((approval) => approval.state === 'pending'));
  }

  async decideApproval(approval: ApprovalRequest, decision: ApprovalDecision): Promise<void> {
    this.approvals = this.approvals.map((item) =>
      item.requestId === approval.requestId
        ? {
            ...item,
            state:
              decision === 'deny'
                ? 'denied'
                : decision === 'allow_for_run'
                  ? 'approved_run'
                  : 'approved_once',
          }
        : item,
    );
    this.runs = this.runs.map((run) =>
      run.runId === approval.runId
        ? { ...run, status: decision === 'deny' ? 'cancelled' : 'running', pendingApprovalCount: 0 }
        : run,
    );
  }

  async listWorkflows(): Promise<SavedWorkflow[]> {
    return structuredClone(this.workflows);
  }

  async launchWorkflow(workflowId: string): Promise<RunSummary> {
    const run: RunSummary = {
      runId: `run-demo-${this.counter++}`,
      status: 'queued',
      kind: workflowId,
      createdAtMs: BASE_TIME + this.counter * 1000,
      updatedAtMs: BASE_TIME + this.counter * 1000,
      workspaceId: 'workspace-demo',
      modelLabel: 'Node default',
      pendingApprovalCount: 0,
    };
    this.runs = [run, ...this.runs];
    return structuredClone(run);
  }

  async sendCapture(capture: CaptureDraft): Promise<{ captureId: string }> {
    return { captureId: `synced-${capture.id}` };
  }

  async revokeDevice(): Promise<void> {
    return;
  }
}
