import type { SqlExecutor } from '@orot/storage';

/** The stored message or call that a memory comes from, for opening it. An entry
 * of an earlier app version has its source in one of the older tables. */
export async function readMessageOfItem(
  sql: SqlExecutor,
  entryId: string,
): Promise<string | undefined> {
  const { rows } = await sql.execute(
    `WITH source(request_id) AS (
       SELECT request_id FROM conversation_change_sources WHERE entry_id = ?1
       UNION ALL SELECT source_request_id FROM conversation_history_receipts WHERE entry_id = ?1
       UNION ALL SELECT request_id FROM ordinary_conversation_memory_notes WHERE entry_id = ?1)
     SELECT request_id FROM source WHERE
       EXISTS (SELECT 1 FROM conversation_artifacts a
         JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
         WHERE a.id = request_id)
       OR EXISTS (SELECT 1 FROM conversation_voice_end_markers m WHERE m.id = request_id)
     LIMIT 1`,
    [entryId],
  );
  return rows[0] && String(rows[0].request_id);
}
