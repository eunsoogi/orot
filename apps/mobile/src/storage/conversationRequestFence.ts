import type { SqlExecutor } from '@orot/storage';
import type { ConversationRecoveryReason } from '../ragConversation/conversationExecutionLease';

/** Reuse the exact existing request fence within the caller's owned transaction. */
export function fenceConversationRequest(
  db: SqlExecutor,
  id: string,
  sessionId: string,
  version: number,
  status: 'interrupted' | 'cancelled',
  reason?: ConversationRecoveryReason,
) {
  return db.execute(
    "UPDATE conversation_requests SET interruption_reason = ?, status = ?, question = CASE WHEN ? = 'cancelled' THEN '' ELSE question END, input_json = CASE WHEN ? = 'cancelled' THEN NULL ELSE input_json END, reviewed_opening_json = CASE WHEN ? = 'cancelled' THEN NULL ELSE reviewed_opening_json END WHERE id = ? AND session_id = ? AND session_version = ? AND (status = 'active' OR (status = 'interrupted' AND (? = 'cancelled' OR ? = 'user-stopped')))",
    [
      status === 'cancelled' ? null : (reason ?? null),
      status,
      status,
      status,
      status,
      id,
      sessionId,
      version,
      status,
      reason ?? null,
    ],
  );
}
