import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  type ConversationRequestAdmission,
  readOriginalRequestAdmission,
} from './conversationRequestAdmission';
import { fenceConversationRequest } from './conversationRequestFence';

/** Retire only the positively admitted, ordinary original returned before dispatch. */
export function createReturnedQuestionStorage(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  ownsDatabase: () => boolean,
) {
  return {
    /** A rejected start without a receipt is not proof of rollback. The
     * original active session cannot be reused after removal, and the request
     * identity is inserted with its row and survives ordinary deletion. */
    async proveReturnedTypedRequestAbsent(
      id: string,
      sessionId: string,
      version: number,
    ) {
      if (!ownsDatabase()) return false;
      await ensure();
      let absent = false;
      await database.transaction(async tx => {
        if (!ownsDatabase()) return;
        const result = await tx.execute(
          `SELECT s.id FROM conversation_artifact_sessions s
           JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
           WHERE s.id=? AND s.version=? AND s.hidden=0
             AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)
             AND NOT EXISTS (SELECT 1 FROM conversation_request_identities x WHERE x.id=?)
             AND NOT EXISTS (SELECT 1 FROM conversation_requests r WHERE r.id=?)
             AND NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id=?)
             AND NOT EXISTS (SELECT 1 FROM conversation_completions c WHERE c.request_id=? OR c.message_id=?)
             AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=?)
             AND NOT EXISTS (SELECT 1 FROM conversation_request_sources x WHERE x.request_id=?)
             AND NOT EXISTS (SELECT 1 FROM conversation_tool_events t WHERE t.message_id=?)`,
          [sessionId, version, id, id, id, id, id, id, id, id],
        );
        absent = result.rows.length === 1 && ownsDatabase();
      });
      return absent && ownsDatabase();
    },
    async retireReturnedTypedRequest(receipt: ConversationRequestAdmission) {
      const original = readOriginalRequestAdmission(database, receipt);
      if (!original || !ownsDatabase()) return false;
      await ensure();
      const read = (tx: SqlExecutor) =>
        tx.execute(
          `SELECT r.status, r.question FROM conversation_requests r
       JOIN conversation_artifact_sessions s ON s.id=r.session_id AND s.version=r.session_version
       JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
       WHERE r.id=? AND r.session_id=? AND r.session_version=? AND r.created_at=?
         AND s.hidden=0 AND g.generation=? AND r.input_json IS NULL
         AND r.local_outcome_json IS NULL AND r.reviewed_opening_json IS NULL
         AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)
         AND NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id=r.id)
         AND NOT EXISTS (SELECT 1 FROM conversation_completions c WHERE c.request_id=r.id)
         AND NOT EXISTS (SELECT 1 FROM conversation_request_sources x WHERE x.request_id=r.id)`,
          [
            original.requestId,
            original.sessionId,
            original.version,
            original.createdAt,
            original.generation,
          ],
        );
      let retired = false;
      await database.transaction(async tx => {
        const row = (await read(tx)).rows[0];
        if (!ownsDatabase() || !row) return;
        if (row.status === 'active' || row.status === 'interrupted')
          await fenceConversationRequest(
            tx,
            original.requestId,
            original.sessionId,
            original.version,
            'cancelled',
          );
        const terminal = (await read(tx)).rows[0];
        if (!ownsDatabase())
          throw new Error('Conversation archive database owner retired.');
        retired = terminal?.status === 'cancelled' && terminal.question === '';
      });
      return retired && ownsDatabase();
    },
  };
}
