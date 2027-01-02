import { RecapResultSchema, projectCurrentRecapResult } from '@orot/domain';
import type { RecapResult } from '@orot/domain';
import type { SqlDatabase, SqlExecutor } from './sql';
import { loadCurrentRecapInput } from './recapInput';
import { requireCurrentRecap } from './visitQuestionRecordValidation';

/** Cache validated output before official writes so a failed save can retry without inference. */
export async function cacheRecapResult(
  database: SqlDatabase,
  value: RecapResult,
  project?: true,
): Promise<RecapResult | null> {
  const original = RecapResultSchema.parse(value);
  let projected: RecapResult | null = null;
  await database.transaction(async (sql) => {
    const input = await loadCurrentRecapInput(sql, original.recordingSourceId);
    if (!input) throw new Error('The recording is no longer linked to a visit.');
    const result = project ? projectCurrentRecapResult(original, input) : original;
    if (!result) return;
    await requireCurrentRecap(sql, result, input);
    await sql.execute(
      `INSERT INTO recap_results (recording_id, payload_json) VALUES (?, ?)
      ON CONFLICT(recording_id) DO UPDATE SET payload_json = excluded.payload_json, saved = 0`,
      [result.recordingSourceId, JSON.stringify(result)],
    );
    projected = result;
  });
  return projected;
}

/** Report saved only after the official write and a second transactional freshness check. */
export async function markRecapSaved(database: SqlDatabase, value: RecapResult): Promise<void> {
  const result = RecapResultSchema.parse(value);
  await database.transaction(async (sql) => {
    const input = await loadCurrentRecapInput(sql, result.recordingSourceId);
    if (!input) throw new Error('The recording is no longer linked to a visit.');
    await requireCurrentRecap(sql, result, input);
    const rows = await sql.execute(
      'SELECT payload_json FROM recap_results WHERE recording_id = ?',
      [result.recordingSourceId],
    );
    if (String(rows.rows[0]?.payload_json) !== JSON.stringify(result))
      throw new Error('The cached Recap changed before saving.');
    await sql.execute('UPDATE recap_results SET saved = 1 WHERE recording_id = ?', [
      result.recordingSourceId,
    ]);
    await sql.execute("UPDATE recap_bindings SET work_status = 'saved' WHERE recording_id = ?", [
      result.recordingSourceId,
    ]);
  });
}

/** A retained cache is usable only while every source and the explicit binding remain current. */
export async function readCurrentRecapResult(
  database: SqlDatabase,
  recordingId: string,
): Promise<RecapResult | null> {
  let result: RecapResult | null = null;
  await database.transaction(async (sql) => {
    const rows = await sql.execute(
      'SELECT payload_json FROM recap_results WHERE recording_id = ?',
      [recordingId],
    );
    if (!rows.rows.length) return;
    const candidate = RecapResultSchema.parse(JSON.parse(String(rows.rows[0].payload_json)));
    const input = await loadCurrentRecapInput(
      sql,
      recordingId,
      candidate.preparedQuestions.map((question) => question.id),
    );
    if (!input) return;
    await requireCurrentRecap(sql, candidate, input);
    result = candidate;
  });
  return result;
}

/** Called only in the official writer's validated transaction. A visit-question
 * edit may have cleared the old cache; never replace a different current result. */
export async function commitRecapResult(
  sql: SqlExecutor,
  expected: RecapResult,
  result: RecapResult,
): Promise<void> {
  const rows = await sql.execute('SELECT payload_json FROM recap_results WHERE recording_id = ?', [
    result.recordingSourceId,
  ]);
  const payload = JSON.stringify(result);
  if (
    rows.rows.length &&
    rows.rows[0]?.payload_json !== JSON.stringify(expected) &&
    rows.rows[0]?.payload_json !== payload
  )
    throw new Error('The cached Recap changed before saving.');
  await sql.execute(
    `INSERT INTO recap_results (recording_id, payload_json, saved) VALUES (?, ?, 1)
    ON CONFLICT(recording_id) DO UPDATE SET payload_json = excluded.payload_json, saved = 1`,
    [result.recordingSourceId, payload],
  );
  const updated = await sql.execute(
    "UPDATE recap_bindings SET work_status = 'saved' WHERE recording_id = ? AND appointment_id = ? AND version = ?",
    [result.recordingSourceId, result.appointmentId, result.binding.version],
  );
  if (updated.rowsAffected !== 1) throw new Error('The Recap binding changed before saving.');
}
