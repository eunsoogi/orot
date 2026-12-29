import { beginCatalogDeletionReceipt } from './catalogDeletionReceipt';
import type { SourceDeletionDetails } from '../storage/localDataClearEvents';
import { isConversationMaterialKind } from './conversationMaterialKind';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { recentSummaryStamp, recentRemovalSelection } from './catalogRowOwner';
import { stampRecentVisitRows } from './recentVisitStamp';
import { readCatalog } from './catalog';
import type { GeneratedReportRow } from './types';
import { preserveAuthoredVisitAnswers } from '../storage/preserveAuthoredVisitAnswers';
import {
  dailyVersionsDeletedWith,
  deleteDailyVersions,
} from '../storage/dailyReportDayDeletion';
import type { CopyChoice } from '../storage/visitQuestionCopies';
import { deletePreparedVisitQuestions } from '../storage/deletePreparedVisitQuestions';

/** A swipe never grants authority: only exact catalog rows enter confirmation.
 * An unavailable row is one too, so that saved text which cannot be read can
 * always be deleted. The offer never changes what opens. */
export function canRemoveCatalogRow(row: GeneratedReportRow): boolean {
  if (row.key !== `${row.origin}:${row.id}`) return false;
  if (row.origin === 'conversation')
    return isConversationMaterialKind(row.kind);
  if (!row.removalVersion) return false;
  return row.origin === 'summary'
    ? row.kind === 'possibilities' ||
        row.kind === 'health_summary' ||
        row.kind === 'daily_report' ||
        (row.kind === 'unavailable_summary' && row.unavailable)
    : row.origin === 'visit' && row.kind === 'visit_questions';
}

// A read may compare the same catalog identity without acquiring write authority.
export { exactRow as matchesCatalogRevision };

interface RemovalAuthority {
  readonly current: () => boolean;
  readonly confirmProtected: () => Promise<boolean>;
}

/** Re-read only catalog metadata. The selected reader and source bodies are deliberately not opened. */
export async function exactRow(
  database: SqlExecutor,
  row: GeneratedReportRow,
  external = Boolean(recentRemovalSelection(row)),
  active?: () => boolean,
) {
  if (active && !active()) return false;
  const [current] = await readCatalog(
    database,
    undefined,
    false,
    undefined,
    1,
    { exact: row, forRemoval: true, current: active },
  );
  if (active && !active()) return false;
  // Overview and Recent select only the active Daily run. A replaced
  // head may leave the same historical run in the full catalog.
  if (external && row.kind === 'daily_report') {
    const head = await database.execute(
      `SELECT 1 FROM daily_report_heads h JOIN daily_report_revisions d
       ON h.identity_key=d.identity_key AND h.revision=d.revision
       WHERE h.deleted=0 AND h.active_run_id=d.run_id AND d.run_id=?`,
      [row.id],
    );
    if ((active && !active()) || head.rows.length !== 1) return false;
  }
  const visitStamp = recentRemovalSelection(row)?.visitStamp;
  if (visitStamp) {
    if (current?.origin !== 'visit') return false;
    await stampRecentVisitRows(database, [current]);
    if ((active && !active()) || recentSummaryStamp(current) !== visitStamp)
      return false;
  }
  return Boolean(
    (!active || active()) &&
    current &&
    current.origin !== 'memory' &&
    // A row that closed or opened since it was listed is not the chosen one.
    current.unavailable === row.unavailable &&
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
  captureCommitted?: (details: SourceDeletionDetails) => void,
): Promise<((choice?: CopyChoice) => Promise<boolean>) | undefined> {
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
  return async choice => {
    if (consumed) return false;
    consumed = true;
    if (!authority.current()) return false;
    let deleted = false;
    let details: SourceDeletionDetails | undefined;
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
        const capture = await beginCatalogDeletionReceipt(tx, captureCommitted);
        let visitQuestionIds: ReadonlySet<string> | undefined;
        if (row.origin === 'summary') {
          deleted = await preserveAuthoredVisitAnswers(tx, () =>
            authority.current()
              ? deleteSummary(tx, row)
              : Promise.resolve(false),
          );
        } else {
          visitQuestionIds = await deleteVisitQuestionGroup(
            tx,
            row.id,
            authority.current,
            choice,
          );
          deleted = visitQuestionIds !== undefined;
        }
        if (deleted) details = await capture?.(visitQuestionIds);
        if (!authority.current()) throw revoked;
      });
    } catch (error) {
      if (choice) choice.skipped = 0;
      if (error !== revoked) throw error;
      return false;
    }
    if (deleted && details) captureCommitted?.(details);
    return deleted;
  };
}

/** Deleting the current Daily Summary of a day, readable or not, deletes its
 * older versions too.
 * Token-only legacy health summary turns can omit indexed source lineage. */
async function deleteSummary(tx: SqlExecutor, row: GeneratedReportRow) {
  const versions =
    row.kind === 'daily_report'
      ? await dailyVersionsDeletedWith(tx, row.id)
      : [];
  const result = await tx.execute(
    'DELETE FROM symptom_summary_runs WHERE id=? AND created_at=?',
    [row.id, row.createdAt],
  );
  if (result.rowsAffected !== 1) return false;
  await tx.execute('DELETE FROM summary_period_policy WHERE summary_id=?', [
    row.id,
  ]);
  await deleteDailyVersions(tx, versions);
  if (
    (row.kind === 'health_summary' || row.kind === 'unavailable_summary') &&
    (await hasConversationArchive(tx))
  )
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
  choice?: CopyChoice,
) {
  const { rows } = await tx.execute(
    `SELECT id FROM visit_questions WHERE CASE WHEN json_valid(payload_json)
      THEN json_extract(payload_json,'$.appointmentId') END=?`,
    [appointmentId],
  );
  if (!current() || rows.some(row => typeof row.id !== 'string')) return;
  const ids = rows.map(row => String(row.id));
  if (await deletePreparedVisitQuestions(tx, appointmentId, ids, choice))
    return new Set(ids);
}
