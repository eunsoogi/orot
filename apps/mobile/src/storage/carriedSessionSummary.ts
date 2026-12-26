import type { SqlDatabase } from '@orot/storage';
import { readOpenSummary } from './carriedSummaryBody';
import {
  CARRIED_SESSION_SUMMARIES_TABLE as copies,
  SESSION_SUMMARY_COPIES,
} from './carriedSummarySchema';
import {
  recordedStart,
  summarySlot,
  turnsBeforeSessionReader,
} from './conversationSessionStarts';

/** The claims that the session of a conversation started with. A summary that
 * was written later is not in them. After a deletion of a source, or when a
 * model may no longer read one, there are none for the rest of the session. */
function carriedSessionSummaryReader(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return async (
    sessionId: string,
    /** Reads for the session of this request instead of the newest one. */
    requestId?: string,
  ): Promise<readonly string[] | undefined> => {
    await ensure();
    let claims: readonly string[] | undefined;
    await database.transaction(async tx => {
      const installed = await tx.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        [copies],
      );
      if (!installed.rows.length) return;
      const { rows } = await tx.execute(
        `SELECT ${recordedStart('?1', '?2')} AS start,
          (SELECT max(start) FROM conversation_session_starts) AS newest`,
        [sessionId, requestId ?? null],
      );
      const start = Number(rows[0]?.start);
      // An older start has given its place to a newer one.
      if (!start || start <= Number(rows[0]?.newest) - SESSION_SUMMARY_COPIES)
        return;
      claims = (
        await readOpenSummary(tx, `SELECT body FROM ${copies} WHERE slot = ?`, [
          summarySlot(start),
        ])
      )?.claims;
    });
    return claims;
  };
}

/** What the storage of a conversation reads about its session starts. */
export const conversationSessionReads = (
  database: SqlDatabase,
  ensure: () => Promise<void>,
) => ({
  readSessionSummary: carriedSessionSummaryReader(database, ensure),
  turnsBeforeSession: turnsBeforeSessionReader(database, ensure),
});
