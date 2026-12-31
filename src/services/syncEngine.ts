import { ChatMessage, DeviceCapability, QueueItem } from '../domain/types';
import { NodeTransport } from '../protocol/transport';

export interface SyncResult {
  sentIds: string[];
  failed: QueueItem[];
  blockedReason?: string;
}

export async function flushQueue(
  items: QueueItem[],
  reachable: boolean,
  capabilities: readonly DeviceCapability[],
  transport: NodeTransport,
  earlier: (sessionId: string) => readonly ChatMessage[] = () => [],
): Promise<SyncResult> {
  if (!reachable) {
    return { sentIds: [], failed: items, blockedReason: 'The computer is not reachable. Nothing was sent.' };
  }

  const sentIds: string[] = [];
  const failed: QueueItem[] = [];
  for (const item of items) {
    if (!capabilities.includes(item.requiredCapability)) {
      failed.push({
        ...item,
        state: 'failed',
        attempts: item.attempts + 1,
        lastError: `Paired device lacks ${item.requiredCapability}.`,
      });
      continue;
    }
    try {
      if (item.payload.kind === 'chat') {
        await transport.sendMessage(item.payload.sessionId, item.payload.text, earlier(item.payload.sessionId));
      } else if (item.payload.kind === 'capture') {
        await transport.sendCapture(item.payload.capture);
      } else {
        await transport.launchWorkflow(item.payload.workflowId);
      }
      sentIds.push(item.id);
    } catch (error) {
      failed.push({
        ...item,
        state: 'failed',
        attempts: item.attempts + 1,
        lastError: error instanceof Error ? error.message : 'Unknown synchronization failure.',
      });
    }
  }
  return { sentIds, failed };
}
