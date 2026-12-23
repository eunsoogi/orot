import { notifyConversationInterruption } from '../replyNotifications/notifyConversationInterruption';
import type { ConversationTurnRetentionInput } from './conversationTurnRetentionInput';
export async function notifyInterruptedTurn(
  input: ConversationTurnRetentionInput,
  status: 'cancelled' | 'interrupted',
  reason?: import('./conversationExecutionLease').ConversationRecoveryReason,
) {
  if (
    status === 'interrupted' &&
    reason !== 'user-stopped' &&
    input.storage.listInterruptedRequests
  )
    await notifyConversationInterruption(
      { listInterruptedRequests: input.storage.listInterruptedRequests },
      {
        requestId: input.turnId,
        sessionId: input.sessionId,
        sessionVersion: input.sessionVersion ?? 0,
      },
    ).catch(() => {}); // Notification delivery cannot turn a saved checkpoint into a failed write.
}
