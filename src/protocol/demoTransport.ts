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
import { chatRunId } from '../services/chatRun';
import { sha256Hex } from './crypto';
import { NodeTransport } from './transport';

const MINUTE = 60_000;
/** How fast the demo writes: one word in this time. */
const WORD_MS = 28;
const THINKING_MS = 700;

const REPORT = new TextEncoder().encode('Demo review evidence is read-only.\n');

const TEXT_ANSWER = `This is the demo, so no model reads your message and this answer is always the same. With your own computer connected, the model that runs there answers here.

What an answer can look like:

- **Lists and emphasis**, as in any chat
- \`inline code\` and whole blocks:

\`\`\`sh
npm run validate
\`\`\`

| Part | Where it runs |
| --- | --- |
| Model | Your computer |
| Files and tools | Your computer |
| This chat | Your computer, shown here |

To connect it, open **Settings**, choose **Leave the demo**, and scan the code from your computer.`;

const TOOL_ANSWER = `The tests ran: **69 passed**, none failed.

This was the demo, so nothing was executed. On your own computer this is a real command, and it only runs after you allow it.`;

export function createDemoProfile(nowMs = Date.now()): NodeProfile {
  return {
    mode: 'demo',
    alias: 'Demo computer',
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
    pairedAtMs: nowMs,
    lastSeenAtMs: nowMs,
    notificationPreference: 'local',
    allowUnpinnedDevelopmentTransport: false,
  };
}

/** One answer that the demo writes. It exists only as events, as on a node. */
interface DemoAnswer {
  sessionId: string;
  messageId: string;
  words: string[];
  /** When the first word is written. Null while it waits for a permission. */
  startsAtMs: number | null;
  approval: ApprovalRequest | null;
  before: Omit<RunEventSummary, 'runId' | 'sequence'>[];
  end: 'completed' | 'cancelled';
  endedAtMs: number | null;
}

export class DemoNodeTransport implements NodeTransport {
  readonly mode = 'demo' as const;
  private counter = 20;
  private sessions: SessionSummary[];
  private messages: Record<string, ChatMessage[]>;
  private runs: RunSummary[];
  private approvals: ApprovalRequest[];
  private workflows: SavedWorkflow[];
  private readonly runEvents: Record<string, RunEventSummary[]>;
  private readonly answers = new Map<string, DemoAnswer>();

  constructor(private readonly now: () => number = Date.now) {
    const start = now();
    this.sessions = [
      { id: 'session-roadmap', title: 'What still needs my approval?', modelLabel: 'Local Qwen 3', updatedAtMs: start - 4 * MINUTE, unreadCount: 0 },
      { id: 'session-release', title: 'Checklist for the next release', modelLabel: 'Local Qwen 3', updatedAtMs: start - 26 * 60 * MINUTE, unreadCount: 0 },
    ];
    this.messages = {
      'session-roadmap': [
        {
          id: 'message-1',
          sessionId: 'session-roadmap',
          role: 'user',
          text: 'What still needs my approval?',
          createdAtMs: start - 5 * MINUTE,
          delivery: 'sent',
        },
        {
          id: 'message-2',
          sessionId: 'session-roadmap',
          role: 'assistant',
          text: 'One action is waiting: writing `RELEASE_NOTES.md` in the demo folder. You find it under **Activity**.',
          createdAtMs: start - 4 * MINUTE,
          delivery: 'sent',
        },
      ],
      'session-release': [
        {
          id: 'message-3',
          sessionId: 'session-release',
          role: 'user',
          text: 'Checklist for the next release',
          createdAtMs: start - 26 * 60 * MINUTE,
          delivery: 'sent',
        },
        {
          id: 'message-4',
          sessionId: 'session-release',
          role: 'assistant',
          text: '1. Run the tests\n2. Raise the version\n3. Write the release notes\n4. Publish',
          createdAtMs: start - 26 * 60 * MINUTE + 9_000,
          delivery: 'sent',
        },
      ],
    };
    this.runs = [
      {
        runId: 'run-demo-review',
        status: 'waiting_approval',
        kind: 'workflow',
        createdAtMs: start - 15 * MINUTE,
        updatedAtMs: start - 3 * MINUTE,
        workspaceId: 'workspace-demo',
        modelLabel: 'Local Qwen 3',
        pendingApprovalCount: 1,
      },
      {
        runId: 'run-demo-index',
        status: 'completed',
        kind: 'task',
        createdAtMs: start - 90 * MINUTE,
        updatedAtMs: start - 61 * MINUTE,
        workspaceId: 'workspace-demo',
        modelLabel: 'Local Llama 3.2',
        pendingApprovalCount: 0,
      },
    ];
    this.approvals = [
      {
        requestId: 'approval-demo-1',
        runId: 'run-demo-review',
        operationSha256: 'a81925d67a4ddb7c78e54783cf234ec6c403798875d469779f57e51b58372f55',
        title: 'write_file',
        detail: 'Create RELEASE_NOTES.md in the demo folder',
        requestedAtMs: start - 3 * MINUTE,
        risk: 'medium',
        state: 'pending',
      },
    ];
    this.workflows = [
      {
        id: 'workflow-daily-triage',
        name: 'Daily triage',
        summary: 'Sorts open tasks by priority. Reads only.',
        requiredCapabilities: ['run_workflows'],
      },
      {
        id: 'workflow-test-suite',
        name: 'Run validation',
        summary: 'Builds the project, then runs lint and tests.',
        requiredCapabilities: ['run_workflows'],
        lastRunAtMs: start - 24 * 60 * MINUTE,
      },
    ];
    this.runEvents = {
      'run-demo-review': [
        { runId: 'run-demo-review', sequence: 1, occurredAtMs: start - 15 * MINUTE, type: 'started', payload: { engine_id: 'demo-engine' } },
        {
          runId: 'run-demo-review',
          sequence: 2,
          occurredAtMs: start - 4 * MINUTE,
          type: 'artifact_added',
          payload: {
            artifact_id: 'artifact-demo-report',
            name: 'review-report.txt',
            media_type: 'text/plain',
            content_sha256: sha256Hex(REPORT),
            size_bytes: REPORT.length,
          },
        },
        {
          runId: 'run-demo-review',
          sequence: 3,
          occurredAtMs: start - 3 * MINUTE,
          type: 'permission_requested',
          payload: { request_id: 'approval-demo-1', tool_name: 'write_file', detail: 'Create RELEASE_NOTES.md in the demo folder', risk_level: 'medium' },
        },
      ],
      'run-demo-index': [
        { runId: 'run-demo-index', sequence: 1, occurredAtMs: start - 90 * MINUTE, type: 'started', payload: { engine_id: 'demo-engine' } },
        { runId: 'run-demo-index', sequence: 2, occurredAtMs: start - 61 * MINUTE, type: 'completed', payload: { summary: 'Indexed 412 files.' } },
      ],
    };
  }

  async checkHealth(): Promise<boolean> {
    return true;
  }

  async listSessions(): Promise<SessionSummary[]> {
    return structuredClone(this.sessions);
  }

  async listMessages(sessionId: string): Promise<ChatMessage[]> {
    for (const runId of this.answers.keys()) this.eventsOf(runId);
    return structuredClone(this.messages[sessionId] ?? []);
  }

  async sendMessage(sessionId: string, text: string): Promise<ChatMessage> {
    const nowMs = this.now();
    const message: ChatMessage = {
      id: `demo-message-${this.counter++}`,
      sessionId,
      role: 'user',
      text,
      createdAtMs: nowMs,
      delivery: 'sent',
      awaitingReply: true,
    };
    this.messages[sessionId] = [...(this.messages[sessionId] ?? []), message];
    const known = this.sessions.find((session) => session.id === sessionId);
    this.sessions = [
      { id: sessionId, title: known?.title ?? text.slice(0, 80), modelLabel: 'Local Qwen 3', updatedAtMs: nowMs, unreadCount: 0 },
      ...this.sessions.filter((session) => session.id !== sessionId),
    ];
    this.startAnswer(message, /\b(tests?|run|build)\b/i.test(text), nowMs);
    return structuredClone(message);
  }

  /** A question about tests shows how a tool asks for permission. */
  private startAnswer(message: ChatMessage, withTool: boolean, nowMs: number): void {
    const runId = chatRunId(message.sessionId, message.id);
    const approval: ApprovalRequest | null = withTool
      ? {
          requestId: `approval-${message.id}`,
          runId,
          operationSha256: sha256Hex(message.id),
          title: 'run_command',
          detail: 'npm test',
          requestedAtMs: nowMs,
          risk: 'medium',
          state: 'pending',
        }
      : null;
    this.answers.set(runId, {
      sessionId: message.sessionId,
      messageId: message.id,
      words: (withTool ? TOOL_ANSWER : TEXT_ANSWER).split(/(?<=\s)/),
      startsAtMs: withTool ? null : nowMs + THINKING_MS,
      approval,
      before: [
        { occurredAtMs: nowMs, type: 'started', payload: { engine_id: 'demo-engine' } },
        ...(approval
          ? [
              {
                occurredAtMs: nowMs,
                type: 'tool_proposed',
                payload: { tool_call_id: 'call-1', tool_name: 'run_command', arguments: { value: { command: 'npm test' } } },
              },
              {
                occurredAtMs: nowMs,
                type: 'permission_requested',
                payload: {
                  request_id: approval.requestId,
                  tool_call_id: 'call-1',
                  tool_name: approval.title,
                  operation_sha256: approval.operationSha256,
                  detail: approval.detail,
                  risk_level: approval.risk,
                },
              },
            ]
          : []),
      ],
      end: 'completed',
      endedAtMs: null,
    });
    if (approval) this.approvals = [...this.approvals, approval];
    this.runs = [
      {
        runId,
        status: approval ? 'waiting_approval' : 'running',
        kind: 'task',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        workspaceId: 'workspace-demo',
        modelLabel: 'Local Qwen 3',
        pendingApprovalCount: approval ? 1 : 0,
      },
      ...this.runs,
    ];
  }

  /** What an answer consists of at this moment. */
  private eventsOf(runId: string): RunEventSummary[] {
    const answer = this.answers.get(runId);
    if (!answer) return this.runEvents[runId] ?? [];
    const nowMs = this.endOf(answer) ?? this.now();
    const events = [...answer.before];
    const start = answer.startsAtMs;
    if (start !== null) {
      const written = Math.min(answer.words.length, Math.floor((nowMs - start) / WORD_MS));
      for (let index = 0; index < written; index += 1) {
        events.push({
          occurredAtMs: start + index * WORD_MS,
          type: 'model_delta',
          payload: { message_id: 'answer', channel: 'assistant', text: answer.words[index] },
        });
      }
    }
    const endedAtMs = this.endOf(answer);
    if (endedAtMs !== null) {
      events.push({ occurredAtMs: endedAtMs, type: answer.end, payload: {} });
      this.finish(runId, answer, endedAtMs);
    }
    return events.map((event, index) => ({ ...event, runId, sequence: index + 1 }));
  }

  private endOf(answer: DemoAnswer): number | null {
    if (answer.endedAtMs !== null) return answer.endedAtMs;
    if (answer.startsAtMs === null) return null;
    const last = answer.startsAtMs + answer.words.length * WORD_MS;
    return this.now() >= last ? last : null;
  }

  private finish(runId: string, answer: DemoAnswer, endedAtMs: number): void {
    const messages = this.messages[answer.sessionId] ?? [];
    if (messages.some((message) => message.id === `${answer.messageId}-reply`)) return;
    const written = answer.startsAtMs === null ? 0 : Math.floor((endedAtMs - answer.startsAtMs) / WORD_MS);
    const text = answer.words.slice(0, Math.max(0, written)).join('').trim();
    this.messages[answer.sessionId] = [
      ...messages.map((message) => {
        if (message.id !== answer.messageId) return message;
        const { awaitingReply: _answered, ...prompt } = message;
        return prompt;
      }),
      {
        id: `${answer.messageId}-reply`,
        sessionId: answer.sessionId,
        role: text ? 'assistant' : 'system',
        text: text || 'Stopped.',
        createdAtMs: endedAtMs,
        delivery: 'sent',
      },
    ];
    this.changeRun(runId, { status: answer.end, pendingApprovalCount: 0 });
  }

  private changeRun(runId: string, change: Partial<RunSummary>): void {
    this.runs = this.runs.map((run) => (run.runId === runId ? { ...run, ...change, updatedAtMs: this.now() } : run));
  }

  async listRuns(): Promise<RunSummary[]> {
    for (const runId of this.answers.keys()) this.eventsOf(runId);
    return structuredClone(this.runs);
  }

  async listRunEvents(runId: string, after = 0): Promise<RunEventSummary[]> {
    return structuredClone(this.eventsOf(runId).filter((event) => event.sequence > after));
  }

  async fetchArtifact(runId: string, artifactId: string): Promise<RemoteArtifact> {
    if (runId !== 'run-demo-review' || artifactId !== 'artifact-demo-report') {
      throw new Error('Demo artifact was not found.');
    }
    return {
      artifactId,
      runId,
      name: 'review-report.txt',
      mediaType: 'text/plain',
      contentSha256: sha256Hex(REPORT),
      sizeBytes: REPORT.length,
      contentBase64: fromByteArray(REPORT),
    };
  }

  async cancelRun(runId: string): Promise<void> {
    const answer = this.answers.get(runId);
    if (answer && this.endOf(answer) === null) {
      answer.end = 'cancelled';
      answer.endedAtMs = this.now();
      this.eventsOf(runId);
    }
    this.approvals = this.approvals.filter((approval) => approval.runId !== runId);
    this.changeRun(runId, { status: 'cancelled', pendingApprovalCount: 0 });
  }

  async engageKillSwitch(): Promise<void> {
    for (const run of this.runs) {
      if (run.status === 'running' || run.status === 'queued' || run.status === 'waiting_approval') await this.cancelRun(run.runId);
    }
  }

  async listApprovals(_runs: RunSummary[]): Promise<ApprovalRequest[]> {
    return structuredClone(this.approvals.filter((approval) => approval.state === 'pending'));
  }

  async decideApproval(approval: ApprovalRequest, decision: ApprovalDecision): Promise<void> {
    const nowMs = this.now();
    this.approvals = this.approvals.filter((item) => item.requestId !== approval.requestId);
    const answer = this.answers.get(approval.runId);
    if (!answer) {
      this.changeRun(approval.runId, { status: decision === 'deny' ? 'cancelled' : 'running', pendingApprovalCount: 0 });
      return;
    }
    const allowed = decision !== 'deny';
    answer.before.push(
      { occurredAtMs: nowMs, type: 'permission_decided', payload: { request_id: approval.requestId, decision } },
      { occurredAtMs: nowMs, type: 'tool_finished', payload: { tool_call_id: 'call-1', outcome: allowed ? 'succeeded' : 'denied' } },
    );
    if (!allowed) answer.words = 'You did not allow it, so the tests did not run.'.split(/(?<=\s)/);
    answer.startsAtMs = nowMs + THINKING_MS;
    this.changeRun(approval.runId, { status: 'running', pendingApprovalCount: 0 });
  }

  async listWorkflows(): Promise<SavedWorkflow[]> {
    return structuredClone(this.workflows);
  }

  async launchWorkflow(workflowId: string): Promise<RunSummary> {
    const nowMs = this.now();
    const run: RunSummary = {
      runId: `run-demo-${this.counter++}`,
      status: 'queued',
      kind: 'workflow',
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      workspaceId: 'workspace-demo',
      modelLabel: 'Local Qwen 3',
      pendingApprovalCount: 0,
    };
    this.workflows = this.workflows.map((workflow) => (workflow.id === workflowId ? { ...workflow, lastRunAtMs: nowMs } : workflow));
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
