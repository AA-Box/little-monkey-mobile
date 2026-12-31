import { AppSnapshot, RunSummary } from '../domain/types';
import { chatRunId } from './chatRun';

export const RUNNING: readonly RunSummary['status'][] = ['queued', 'running', 'waiting_approval', 'paused', 'cancelling'];

export const STATUS_WORDS = {
  queued: 'Waiting to start',
  running: 'Running',
  waiting_approval: 'Waits for you',
  paused: 'Paused',
  cancelling: 'Stopping',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Stopped',
  needs_reconciliation: 'Check it on the computer',
} as const satisfies Record<RunSummary['status'], string>;

export function statusTone(status: RunSummary['status']): 'normal' | 'good' | 'warn' | 'bad' {
  if (status === 'completed') return 'good';
  if (status === 'failed' || status === 'needs_reconciliation') return 'bad';
  if (status === 'waiting_approval') return 'warn';
  return 'normal';
}

export interface ChatOfRun {
  sessionId: string;
  prompt: string;
}

/** Which prompt each chat run answers. Other runs are not in it. */
export function chatsOfRuns(messages: AppSnapshot['messages']): Map<string, ChatOfRun> {
  const chats = new Map<string, ChatOfRun>();
  for (const [sessionId, list] of Object.entries(messages)) {
    for (const message of list) {
      if (message.role !== 'user' || message.delivery !== 'sent') continue;
      chats.set(chatRunId(sessionId, message.id), { sessionId, prompt: message.text.replace(/\s+/g, ' ').slice(0, 120) });
    }
  }
  return chats;
}

/** A run says what kind it is, and nothing about its content. */
export function runTitle(run: RunSummary, chat: ChatOfRun | undefined): string {
  if (chat) return chat.prompt;
  const kind = run.kind.replaceAll('_', ' ');
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}
