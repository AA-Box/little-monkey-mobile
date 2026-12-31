import { concatBytes, utf8ToBytes } from '@noble/hashes/utils';
import { ApprovalRequest, ChatMessage, RunEventSummary } from '../domain/types';
import { sha256Hex } from '../protocol/crypto';

/** The digest of the node's fixed route for chats from a phone: the recipe
 * `mobile-chat`, no parameters, no repository, one session per thread,
 * priority 0, and an answer to the conversation (`channels/routing.rs`). */
const CHAT_ROUTE_DIGEST = sha256Hex(
  concatBytes(
    utf8ToBytes('mobile-chat'),
    Uint8Array.of(0, 3),
    utf8ToBytes('thread'),
    Uint8Array.of(4, 0, 0, 0, 0, 1),
  ),
);

const known = new Map<string, string>();

/** The run in which the node answers a prompt. The node derives this name from
 * the chat and the prompt, so that a repeated request never starts a second
 * run; the phone derives it in the same way to read the answer while it is
 * being written. If a node names its runs differently, nothing is found under
 * the name and the answer arrives with the messages of the chat. */
export function chatRunId(sessionId: string, messageId: string): string {
  const key = `mobile:${sessionId}:${messageId}`;
  let runId = known.get(key);
  if (!runId) {
    const job = sha256Hex(concatBytes(utf8ToBytes(key), Uint8Array.of(0), utf8ToBytes(CHAT_ROUTE_DIGEST)));
    runId = `cli-task-${sha256Hex(`external:daemon:ingress-${job.slice(0, 32)}`).slice(0, 32)}`;
    known.set(key, runId);
  }
  return runId;
}

export interface ReplyStep {
  id: string;
  tool: string;
  detail: string;
  state: 'running' | 'done' | 'failed';
}

/** An answer that the node is still working on. */
export interface LiveReply {
  messageId: string;
  runId: string;
  text: string;
  steps: ReplyStep[];
  approval: ApprovalRequest | null;
  state: 'waiting' | 'working' | 'completed' | 'failed' | 'cancelled';
  /** Why it failed, or the summary of a run without any other output. */
  note: string | null;
  cursor: number;
  lastPart: string | null;
}

export function emptyReply(sessionId: string, messageId: string): LiveReply {
  return {
    messageId,
    runId: chatRunId(sessionId, messageId),
    text: '',
    steps: [],
    approval: null,
    state: 'waiting',
    note: null,
    cursor: 0,
    lastPart: null,
  };
}

export function isFinished(reply: LiveReply): boolean {
  return reply.state === 'completed' || reply.state === 'failed' || reply.state === 'cancelled';
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function toolArguments(value: unknown): Record<string, unknown> {
  const args = value && typeof value === 'object' ? (value as { value?: unknown }).value : null;
  return args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
}

/** The argument that says most about a tool call, such as its path or command. */
function stepDetail(value: unknown): string {
  const fields = toolArguments(value);
  for (const name of ['path', 'file_path', 'command', 'query', 'pattern', 'url', 'name']) {
    if (typeof fields[name] === 'string') return (fields[name] as string).split('\n')[0]!.slice(0, 120);
  }
  return '';
}

const OPERATION_CHARACTERS = 6_000;

/** What a tool wants to do: one line, and all of its arguments. The request
 * for permission itself leaves both out. */
export function proposedOperation(
  events: readonly RunEventSummary[],
  toolCallId: unknown,
): { detail: string; text: string } | null {
  const proposed = events.find((event) => event.type === 'tool_proposed' && event.payload.tool_call_id === toolCallId);
  if (!proposed) return null;
  const lines = Object.entries(toolArguments(proposed.payload.arguments)).map(
    ([name, value]) => `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
  );
  const all = lines.join('\n');
  return {
    detail: stepDetail(proposed.payload.arguments),
    text: all.length > OPERATION_CHARACTERS ? `${all.slice(0, OPERATION_CHARACTERS)}\n[…]` : all,
  };
}

function withStep(steps: ReplyStep[], id: string, change: Partial<ReplyStep>): ReplyStep[] {
  return steps.map((step) => (step.id === id ? { ...step, ...change } : step));
}

/** Most tools come without a rating. Calling them all high would make the word
 * worthless where it is meant. */
export function approvalRisk(value: unknown): ApprovalRequest['risk'] {
  return value === 'low' || value === 'high' ? value : 'medium';
}

/** Takes the next events of the run into the answer. */
export function withEvents(reply: LiveReply, events: RunEventSummary[]): LiveReply {
  const operationOf = (toolCallId: unknown) => {
    const operation = proposedOperation(events, toolCallId);
    return operation ? { ...(operation.detail ? { detail: operation.detail } : {}), operation: operation.text } : {};
  };
  return events.reduce<LiveReply>((current, event) => {
    if (event.sequence <= current.cursor) return current;
    const next = { ...current, cursor: event.sequence };
    const { payload } = event;
    switch (event.type) {
      case 'started':
        return { ...next, state: 'working' };
      case 'model_delta': {
        if (payload.channel !== 'assistant') return next;
        const part = text(payload.message_id);
        const gap = current.text && current.lastPart !== part ? '\n\n' : '';
        return { ...next, state: 'working', text: current.text + gap + text(payload.text), lastPart: part };
      }
      case 'tool_proposed':
        return {
          ...next,
          state: 'working',
          steps: [
            ...current.steps,
            { id: text(payload.tool_call_id), tool: text(payload.tool_name), detail: stepDetail(payload.arguments), state: 'running' },
          ],
        };
      case 'tool_finished':
        return {
          ...next,
          steps: withStep(current.steps, text(payload.tool_call_id), { state: payload.outcome === 'succeeded' ? 'done' : 'failed' }),
        };
      case 'permission_requested':
        return {
          ...next,
          approval: {
            requestId: text(payload.request_id),
            runId: current.runId,
            operationSha256: text(payload.operation_sha256),
            title: text(payload.tool_name) || 'Tool',
            detail: text(payload.detail),
            ...operationOf(payload.tool_call_id),
            requestedAtMs: event.occurredAtMs,
            risk: approvalRisk(payload.risk_level),
            state: 'pending',
          },
        };
      case 'permission_decided':
        return current.approval?.requestId === payload.request_id ? { ...next, approval: null } : next;
      case 'completed':
        return { ...next, state: 'completed', approval: null, note: text(payload.summary) || null };
      case 'failed':
        return { ...next, state: 'failed', approval: null, note: text(payload.message) || null };
      case 'cancelled':
        return { ...next, state: 'cancelled', approval: null, note: text(payload.reason) || null };
      default:
        return next;
    }
  }, reply);
}

/** What the chat shows for a finished run that the node did not put into it. */
export function replyMessage(sessionId: string, reply: LiveReply, nowMs: number): ChatMessage {
  const answered = reply.text.trim().length > 0;
  const role = reply.state === 'completed' || (reply.state === 'cancelled' && answered) ? 'assistant' : 'system';
  return {
    id: `${reply.messageId}-reply`,
    sessionId,
    role,
    text:
      role === 'assistant'
        ? reply.text.trim() || reply.note || 'The run finished without any output.'
        : reply.state === 'cancelled'
          ? 'Stopped.'
          : `The computer could not answer this. ${reply.note ?? ''}`.trim(),
    createdAtMs: nowMs,
    delivery: 'sent',
    fromRun: true,
  };
}

export interface FollowSteps {
  /** The events behind the cursor, or null when this phone may not see the run. */
  events(runId: string, after: number): Promise<RunEventSummary[] | null>;
  /** Reads the chat again. True once the answer is in it. */
  answered(): Promise<boolean>;
  show(reply: LiveReply): void;
  /** The run ended, but the node does not put its answer into the chat. */
  settle(reply: LiveReply): void;
  wait(milliseconds: number): Promise<void>;
  stopped(): boolean;
}

/** How often the node is asked. Quick at first, because most answers are. */
export function pause(round: number): number {
  if (round < 75) return 400;
  return round < 200 ? 1_500 : 4_000;
}

/** How often the chat is read again after the end of the run, before the
 * answer is taken from the events. */
const ROUNDS_AFTER_END = 3;

/** Follows one prompt until its answer is in the chat. */
export async function followReply(start: LiveReply, steps: FollowSteps): Promise<void> {
  let reply = start;
  let visible = true;
  let afterEnd = 0;
  for (let round = 0; !steps.stopped(); round += 1) {
    if (visible && !isFinished(reply)) {
      const events = await steps.events(reply.runId, reply.cursor);
      if (steps.stopped()) return;
      if (events === null) visible = false;
      else if (events.length > 0) {
        reply = withEvents(reply, events);
        steps.show(reply);
      }
    }
    // While the events tell how far the answer is, the chat has nothing new.
    if (!visible || isFinished(reply)) {
      if (await steps.answered()) return;
      if (steps.stopped()) return;
      if (isFinished(reply)) {
        afterEnd += 1;
        if (afterEnd >= ROUNDS_AFTER_END) {
          steps.settle(reply);
          return;
        }
      }
    }
    await steps.wait(pause(round));
  }
}
