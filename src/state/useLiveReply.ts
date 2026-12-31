import { useEffect, useState } from 'react';

import { emptyReply, followReply, LiveReply } from '../services/chatRun';
import { useApp } from './AppProvider';

const AFTER_ERROR_MS = 3_000;

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** The answer that the computer is writing in this chat, or null when nothing
 * is unanswered. Follows it only while the chat is on the screen. */
export function useLiveReply(sessionId: string | null): LiveReply | null {
  const { snapshot, actions } = useApp();
  const [reply, setReply] = useState<LiveReply | null>(null);
  const online = snapshot.sync.reachability === 'online';
  const messageId = sessionId
    ? snapshot.messages[sessionId]?.find((message) => message.awaitingReply)?.id ?? null
    : null;

  useEffect(() => {
    if (!sessionId || !messageId || !online) return;
    let stopped = false;
    void (async () => {
      while (!stopped) {
        try {
          await followReply(emptyReply(sessionId, messageId), {
            events: actions.readReply,
            answered: async () => {
              const messages = await actions.loadMessages(sessionId);
              return !messages.some((message) => message.id === messageId && message.awaitingReply);
            },
            show: (next) => {
              if (!stopped) setReply(next);
            },
            settle: (finished) => actions.settleReply(sessionId, finished),
            wait,
            stopped: () => stopped,
          });
          // The run and what it asked for are over. The lists say so only now.
          void actions.refresh();
          return;
        } catch {
          // The provider noted it if the computer is gone. Then this effect ends.
          await wait(AFTER_ERROR_MS);
        }
      }
    })();
    return () => {
      stopped = true;
    };
  }, [actions, messageId, online, sessionId]);

  if (!sessionId || !messageId) return null;
  return reply?.messageId === messageId ? reply : emptyReply(sessionId, messageId);
}
