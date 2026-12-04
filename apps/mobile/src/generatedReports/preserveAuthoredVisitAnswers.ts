import type { SqlExecutor } from '@orot/storage';

// Only authored revisions survive. Remove the question body, automatic answer,
// and all source locators from the replacement before it crosses the bridge.
const detachedPayload = `json_set(
  json_remove(payload, '$.questionSources', '$.automaticSource', '$.analysisKey'),
  '$.questionText', '',
  '$.sourceDeleted', json('true'),
  '$.provenance', json_object('origin', 'user_reported', 'sourceRecordIds', json('[]'))
)`;

/** Material deletion can remove an official answer through several trigger paths.
 * Capture redacted authored revisions within the same transaction, then restore
 * only records the cascade consumed. Their deleted sources are never restored. */
export async function preserveAuthoredVisitAnswers(
  tx: SqlExecutor,
  remove: () => Promise<boolean>,
): Promise<boolean> {
  const tables = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='visit_question_records'",
  );
  if (!tables.rows.length) return remove();

  const { rows: authored } = await tx.execute(`
    SELECT id, revision, ${detachedPayload} AS payload,
      coalesce(json_extract(payload,'$.effectiveAt'),effective_at) AS effective_at,
      coalesce(json_extract(payload,'$.recordedAt'),recorded_at) AS recorded_at,
      coalesce(json_extract(payload,'$.ingestedAt'),ingested_at) AS ingested_at
    FROM (
      SELECT r.id, r.effective_at, r.recorded_at, r.ingested_at,
        h.revision, h.payload_json AS payload
      FROM visit_question_records r
      JOIN visit_question_record_history h ON h.record_id = r.id
      UNION ALL
      SELECT r.id, r.effective_at, r.recorded_at, r.ingested_at,
        json_extract(r.payload_json,'$.revision'), r.payload_json
      FROM visit_question_records r
      WHERE NOT EXISTS (
        SELECT 1 FROM visit_question_record_history h WHERE h.record_id = r.id
          AND h.revision = json_extract(r.payload_json,'$.revision')
      )
    )
    WHERE json_extract(payload,'$.sourceMethod') = 'manual_confirmed'
      OR json_extract(payload,'$.editOrigin') = 'user_edit'
    ORDER BY id, revision DESC
  `);
  const deleted = await remove();
  if (!deleted || !authored.length) return deleted;

  const ids = JSON.stringify([...new Set(authored.map(row => row.id))]);
  const { rows: remaining } = await tx.execute(
    'SELECT id FROM visit_question_records WHERE id IN (SELECT value FROM json_each(?))',
    [ids],
  );
  const survivors = new Set(remaining.map(row => row.id));
  const restored = new Set();
  for (const row of authored) {
    if (survivors.has(row.id)) continue;
    if (!restored.has(row.id)) {
      // The current-row insert records the newest surviving authored revision
      // in history through the canonical repository trigger.
      await tx.execute(
        'INSERT INTO visit_question_records (id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)',
        [
          row.id!,
          row.effective_at!,
          row.recorded_at!,
          row.ingested_at!,
          row.payload!,
        ],
      );
      restored.add(row.id);
    } else {
      await tx.execute(
        'INSERT INTO visit_question_record_history (record_id,revision,payload_json) VALUES (?,?,?)',
        [row.id!, row.revision!, row.payload!],
      );
    }
  }
  return true;
}
