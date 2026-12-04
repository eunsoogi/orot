import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { readCatalog } from './catalog';
import type { GeneratedReportRow } from './types';

/** A swipe never grants authority: only exact, available catalog rows enter confirmation. */
export function canRemoveCatalogRow(row: GeneratedReportRow): boolean {
  if (row.unavailable || row.key !== `${row.origin}:${row.id}`) return false;
  if (row.origin === 'conversation') return row.kind === 'possibilities';
  if (!row.removalVersion) return false;
  return row.origin === 'summary'
    ? row.kind === 'possibilities' ||
        row.kind === 'health_summary' ||
        row.kind === 'daily_report'
    : row.origin === 'visit' && row.kind === 'visit_questions';
}

interface RemovalAuthority {
  readonly current: () => boolean;
  readonly confirmProtected: () => Promise<boolean>;
}

/** Re-read only catalog metadata. The selected reader and source bodies are deliberately not opened. */
async function exactRow(database: SqlExecutor, row: GeneratedReportRow) {
  const [current] = await readCatalog(
    database,
    undefined,
    false,
    undefined,
    1,
    { exact: row, forRemoval: true },
  );
  return Boolean(
    current &&
    current.origin !== 'memory' &&
    !current.unavailable &&
    current.origin === row.origin &&
    current.kind === row.kind &&
    current.id === row.id &&
    current.removalVersion === row.removalVersion,
  );
}

/** Confirm the same run or authored appointment membership at the write boundary.
 * Delete the canonical rows so the storage triggers retire their derived content. */
export async function prepareOtherCatalogRemoval(
  database: SqlDatabase,
  row: GeneratedReportRow,
  authority: RemovalAuthority,
): Promise<(() => Promise<boolean>) | undefined> {
  if (
    row.origin === 'conversation' ||
    !row.removalVersion ||
    !canRemoveCatalogRow(row) ||
    !authority.current() ||
    !(await authority.confirmProtected()) ||
    !authority.current() ||
    !(await exactRow(database, row)) ||
    !authority.current()
  )
    return;
  let consumed = false;
  return async () => {
    if (consumed) return false;
    consumed = true;
    if (!authority.current()) return false;
    let deleted = false;
    const revoked = new Error('Generated material catalog owner was lost.');
    try {
      await database.transaction(async tx => {
        if (
          !(await authority.confirmProtected()) ||
          !authority.current() ||
          !(await exactRow(tx, row)) ||
          !authority.current()
        )
          return;
        deleted =
          row.origin === 'summary'
            ? await deleteSummary(tx, row)
            : await deleteVisitQuestionGroup(tx, row.id);
        if (!authority.current()) throw revoked;
      });
    } catch (error) {
      if (error !== revoked) throw error;
      return false;
    }
    return deleted;
  };
}

/** Token-only legacy health summary turns can omit indexed source lineage. */
async function deleteSummary(tx: SqlExecutor, row: GeneratedReportRow) {
  const result = await tx.execute(
    'DELETE FROM symptom_summary_runs WHERE id=? AND created_at=?',
    [row.id, row.createdAt],
  );
  if (result.rowsAffected !== 1) return false;
  await tx.execute('DELETE FROM summary_period_policy WHERE summary_id=?', [
    row.id,
  ]);
  if (row.kind === 'health_summary' && (await hasConversationArchive(tx)))
    await tx.execute(
      `DELETE FROM conversation_artifacts WHERE CASE WHEN json_valid(result_json)
        THEN json_extract(result_json,'$.healthSummary.summaryId') END = ?`,
      [row.id],
    );
  return true;
}

async function hasConversationArchive(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_artifacts'",
  );
  return rows.length === 1;
}

// Visit rows own the prepared questions. Their appointment and independently
// authored official answers are separate records. A chat draft is a copy only
// when its candidate identities belong to this exact appointment group.
async function deleteVisitQuestionGroup(
  tx: SqlExecutor,
  appointmentId: string,
) {
  const group = `SELECT id FROM visit_questions WHERE CASE WHEN json_valid(payload_json)
    THEN json_extract(payload_json,'$.appointmentId') END = ?`;
  // The storage cascade also deletes official answers and their history.
  // Require separate authorization for any independently authored answer.
  const official = await tx.execute(
    `SELECT 1 FROM visit_question_records
      WHERE json_extract(payload_json,'$.questionId') IN (${group})
        AND (json_extract(payload_json,'$.sourceMethod') IS NOT 'ai_generated'
          OR json_extract(payload_json,'$.editOrigin') IS NOT 'ai_analysis')
      LIMIT 1`,
    [appointmentId],
  );
  if (official.rows.length) return false;
  const { rows } = await tx.execute(group, [appointmentId]);
  const ids = JSON.stringify(rows.map(row => row.id));
  const selected = 'SELECT value FROM json_each(?)';
  // Keep only opaque IDs. An older open review cannot save these candidates
  // again after the deletion commits, even when it still holds the draft.
  await tx.execute(`CREATE TABLE IF NOT EXISTS deleted_generated_visit_questions (
    id TEXT PRIMARY KEY NOT NULL
  )`);
  for (const event of ['INSERT', 'UPDATE OF id'] as const)
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS deleted_generated_visit_question_${event === 'INSERT' ? 'insert' : 'update'}
      BEFORE ${event} ON visit_questions
      WHEN EXISTS (SELECT 1 FROM deleted_generated_visit_questions WHERE id=NEW.id)
      BEGIN SELECT RAISE(ABORT, 'Deleted generated question cannot be restored.'); END`);
  await tx.execute(
    `INSERT INTO deleted_generated_visit_questions(id) ${selected}`,
    [ids],
  );
  const result = await tx.execute(
    `DELETE FROM visit_questions WHERE id IN (${selected})`,
    [ids],
  );
  if (!rows.length || result.rowsAffected !== rows.length)
    throw new Error('The prepared question group changed during deletion.');
  if (await hasConversationArchive(tx)) {
    const draft = `CASE WHEN json_valid(result_json)
      THEN json_extract(result_json,'$.visitQuestions.appointmentId') END = ?`;
    const candidates = "json_each(result_json,'$.visitQuestions.candidates')";
    const matches = `EXISTS (
      SELECT 1 FROM json_each(?) q
      WHERE q.value=json_extract(c.value,'$.identity.id')
    )`;
    await tx.execute(
      `DELETE FROM conversation_artifacts WHERE ${draft}
        AND EXISTS (SELECT 1 FROM ${candidates} c WHERE ${matches})
        AND NOT EXISTS (SELECT 1 FROM ${candidates} c WHERE NOT ${matches})`,
      [appointmentId, ids, ids],
    );
    // A single draft can include unsaved candidates. Erase only the archived
    // copies we own and let the existing mutation fence retire the old render.
    await tx.execute(
      `UPDATE conversation_artifacts
        SET result_json=json_set(result_json,'$.visitQuestions.candidates',
          json((SELECT json_group_array(json(c.value))
            FROM ${candidates} c WHERE NOT ${matches})))
        WHERE ${draft}
          AND EXISTS (SELECT 1 FROM ${candidates} c WHERE ${matches})`,
      [ids, appointmentId, ids],
    );
  }
  return true;
}
