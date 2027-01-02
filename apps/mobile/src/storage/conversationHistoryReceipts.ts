import type { SqlExecutor } from '@orot/storage';

/** Where the notes and records came from that earlier versions of the app saved. */
export async function setupConversationHistoryReceipts(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_history_receipts ' +
      '(request_id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, entry_id TEXT NOT NULL, source_request_id TEXT NOT NULL)',
  );
  // Removing the source conversation removes private provenance; request identity tombstones
  // still prevent resurrection. Deleting only history keeps the receipt as a write fence.
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS conversation_history_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN DELETE FROM conversation_history_receipts WHERE session_id = OLD.id; END',
  );
}
