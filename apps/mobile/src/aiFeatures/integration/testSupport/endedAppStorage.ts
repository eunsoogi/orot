import type { SqlDatabase } from '@orot/storage';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { recoverConversationHealthHistoryResult } from '../../../storage/recoverConversationHealthHistory';
import type { AiFeatureLocalData } from '../localData';

/** The app's own saves over a test database, as its local data offers them. */
export const saveData = (
  database: SqlDatabase,
): Partial<AiFeatureLocalData> => ({
  saveConversationHistory: (save, signal) =>
    saveConversationHealthHistory(database, save, signal),
  recoverConversationHistoryResult: (save, signal, stoppedAfterWrite) =>
    recoverConversationHealthHistoryResult(
      database,
      save,
      signal,
      stoppedAfterWrite,
    ),
  confirmAuthoredMemoryTerminal: (save, signal) =>
    confirmAuthoredMemoryTerminal(database, save, signal),
});

/** What the file holds of the requests of an ended app. */
export const storedRequests = (database: SqlDatabase) => ({
  /** The saved point as a version before this one wrote it. */
  forgetOrigin: () =>
    database.execute(
      `UPDATE conversation_cold_resumes
         SET payload = json_remove(payload, '$.reconstruction.origin')`,
    ),
  /** The points that a tap can still use. */
  async usablePoints() {
    const { rows } = await database.execute(
      `SELECT w.request_id FROM conversation_workflow_resumes w
         JOIN conversation_cold_resumes c ON c.request_id = w.request_id
         WHERE w.claimed = 0`,
    );
    return rows.map(row => row.request_id);
  },
  async lastRequest() {
    const { rows } = await database.execute(
      `SELECT id, session_id, session_version, status, interruption_reason,
          question, created_at FROM conversation_requests ORDER BY rowid DESC LIMIT 1`,
    );
    const row = rows[0]!;
    return {
      status: row.status,
      reason: row.interruption_reason,
      question: String(row.question),
      createdAt: String(row.created_at),
      identity: {
        requestId: String(row.id),
        sessionId: String(row.session_id),
        sessionVersion: Number(row.session_version),
      },
    };
  },
});
