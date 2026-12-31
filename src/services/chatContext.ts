import type { ChatMessage } from '../domain/types';

/** The node starts a new run for every prompt and gives it the prompt alone, so
 * that the model knows nothing of the chat before it. Until the node does it,
 * the phone sends the last part of the chat in front of the prompt, between two
 * lines by which it is found and hidden again when the chat is read. */
const OPEN = '<conversation_so_far>';
const CLOSE = '</conversation_so_far>';
const BLOCK = /^<conversation_so_far>\n[\s\S]*?\n<\/conversation_so_far>\n\n/;

/** Local models often read no more than a few thousand words at once. */
const MOST_CHARACTERS = 12_000;
const MOST_PER_MESSAGE = 4_000;

function shortened(text: string): string {
  const safe = text.replaceAll('conversation_so_far>', 'conversation-so-far>').trim();
  return safe.length > MOST_PER_MESSAGE ? `${safe.slice(0, MOST_PER_MESSAGE)} […]` : safe;
}

export function withContext(earlier: readonly ChatMessage[], prompt: string): string {
  const parts: string[] = [];
  let characters = 0;
  for (const message of [...earlier].reverse()) {
    if (message.delivery !== 'sent' || message.role === 'system' || !message.text.trim()) continue;
    const part = `${message.role === 'user' ? 'User' : 'Assistant'}: ${shortened(message.text)}`;
    if (characters + part.length > MOST_CHARACTERS) break;
    characters += part.length;
    parts.unshift(part);
  }
  return parts.length > 0 ? `${OPEN}\n${parts.join('\n\n')}\n${CLOSE}\n\n${prompt}` : prompt;
}

export function withoutContext(text: string): string {
  return text.replace(BLOCK, '');
}
