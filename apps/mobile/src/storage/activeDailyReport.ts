import type { SqlExecutor } from '@orot/storage';
import { summaryCatalogRevisions } from './summaryCatalogRevisions';
import { visibleSummary } from './symptomSummaryQuarantine';
import {
  activeDailyBodyAdmission,
  savedBodySourceReceipt,
} from './savedReportBodyAdmission';

/** A `display` read shows the saved text also while the deletion of a symptom
 * that it used is pending. Every other read treats that run as gone. */
export async function selectActiveReport(
  tx: SqlExecutor,
  key: string,
  display = false,
  withCatalogRevision = false,
) {
  const catalogRevision = withCatalogRevision
    ? `COALESCE((SELECT revision FROM ${summaryCatalogRevisions} WHERE summary_id=r.id),0)`
    : 'NULL';
  // Pin the head and its exact visible body in one SQLite statement. A
  // quarantined or absent body must still read as deleted, not missing.
  const read = (receiptTable: boolean) =>
    tx.execute(
      `SELECT h.active_run_id, h.revision, h.deleted, r.result_json,
        ${catalogRevision} AS catalog_revision, (${activeDailyBodyAdmission({ identity: 'h.identity_key', display, receipt: receiptTable ? savedBodySourceReceipt : '0' })}) AS body_admitted,
        EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = r.id) AS invalid
        FROM daily_report_heads h
        LEFT JOIN symptom_summary_runs r ON r.id = h.active_run_id
          AND h.deleted IS NOT 1 AND typeof(h.active_run_id) = 'text'${display ? '' : ` AND ${visibleSummary}`}
        WHERE h.identity_key = ?`,
      [key],
    );
  const row = await read(true).catch(error => {
    // A legacy store without this receipt table can prove an unmarked row only.
    if (String(error).includes('no such table: saved_report_source_edits'))
      return read(false);
    throw error;
  });
  const chosen = row.rows[0];
  if (!chosen) return { status: 'missing' as const };
  if (
    chosen.deleted === 1 ||
    typeof chosen.active_run_id !== 'string' ||
    typeof chosen.result_json !== 'string'
  )
    return { status: 'deleted' as const };
  if (typeof chosen.revision !== 'number') return { status: 'error' as const };
  if (chosen.body_admitted !== 1)
    return {
      status: 'stale' as const,
      runId: chosen.active_run_id,
      revision: chosen.revision,
      sourceStatus: 'stale' as const,
    };
  return {
    status: 'candidate' as const,
    runId: chosen.active_run_id,
    revision: chosen.revision,
    catalogRevision: chosen.catalog_revision,
    raw: chosen.result_json,
    invalid: chosen.invalid === 1,
  };
}
