import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { readCatalog } from './catalog';
import type { GeneratedReportRow } from './types';
import { preserveAuthoredVisitAnswers } from '../storage/preserveAuthoredVisitAnswers';
import { deletePreparedVisitQuestions } from '../storage/deletePreparedVisitQuestions';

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

// A read may compare the same catalog identity without acquiring write authority.
export { exactRow as matchesCatalogRevision };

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
            ? await preserveAuthoredVisitAnswers(tx, () =>
                authority.current()
                  ? deleteSummary(tx, row)
                  : Promise.resolve(false),
              )
            : await deleteVisitQuestionGroup(tx, row.id, authority.current);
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

async function deleteVisitQuestionGroup(
  tx: SqlExecutor,
  appointmentId: string,
  current: () => boolean,
) {
  const { rows } = await tx.execute(
    `SELECT id FROM visit_questions WHERE CASE WHEN json_valid(payload_json)
      THEN json_extract(payload_json,'$.appointmentId') END=?`,
    [appointmentId],
  );
  if (!current()) return false;
  return deletePreparedVisitQuestions(
    tx,
    appointmentId,
    rows.map(row => String(row.id)),
  );
}
