import type { SqlDatabase } from '@orot/storage';

/** Transactional tombstone + delete for an At a Glance visit draft whose
 * appointment disappeared before the card settled. SQLite triggers clean
 * linked tool events, sources, periods, completions, and requests. */
export async function discardRemovedVisitArtifact(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  sessionId: string,
  artifactId: string,
  appointmentId: string,
): Promise<boolean> {
  if (!sessionId || !artifactId || !appointmentId) return false;
  await ensure();
  let removed = false;
  await database.transaction(async tx => {
    const match = await tx.execute(
      `SELECT id FROM conversation_artifacts
       WHERE id = ? AND session_id = ?
         AND json_valid(result_json)
         AND json_extract(result_json, '$.visitQuestions.appointmentId') = ?
       LIMIT 1`,
      [artifactId, sessionId, appointmentId],
    );
    if (!match.rows.length) return;
    await tx.execute(
      'INSERT OR IGNORE INTO conversation_deleted_artifacts (id) VALUES (?)',
      [artifactId],
    );
    const deleted = await tx.execute(
      'DELETE FROM conversation_artifacts WHERE id = ? AND session_id = ?',
      [artifactId, sessionId],
    );
    removed = (deleted.rowsAffected ?? 0) > 0;
  });
  return removed;
}
