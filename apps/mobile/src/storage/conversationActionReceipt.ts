import type { SqlExecutor } from '@orot/storage';

/** Execution identity is supplied by the workflow, never by model output. */
export interface ConversationActionIdentity {
  readonly operationRunId: string;
  readonly operationKey: string;
}

/** Receipts end with their session. */
export async function setupConversationActionReceipts(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_action_receipts ' +
      '(request_id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, identity_json TEXT NOT NULL)',
  );
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS conversation_action_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN DELETE FROM conversation_action_receipts WHERE session_id = OLD.id; END',
  );
}
