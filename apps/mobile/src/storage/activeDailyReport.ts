import type { SqlExecutor } from '@orot/storage';
import { summaryCatalogRevisions } from './summaryCatalogRevisions';
import { visibleSummary } from './symptomSummaryQuarantine';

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
  const row = (
    await tx.execute(
      `SELECT h.active_run_id, h.revision, h.deleted, r.result_json,
        ${catalogRevision} AS catalog_revision,
        EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = r.id) AS invalid
        FROM daily_report_heads h
        LEFT JOIN symptom_summary_runs r ON r.id = h.active_run_id
          AND h.deleted IS NOT 1 AND typeof(h.active_run_id) = 'text'${display ? '' : ` AND ${visibleSummary}`}
        WHERE h.identity_key = ?`,
      [key],
    )
  ).rows[0];
  if (!row) return { status: 'missing' as const };
  if (
    row.deleted === 1 ||
    typeof row.active_run_id !== 'string' ||
    typeof row.result_json !== 'string'
  )
    return { status: 'deleted' as const };
  if (typeof row.revision !== 'number') return { status: 'error' as const };
  return {
    status: 'candidate' as const,
    runId: row.active_run_id,
    revision: row.revision,
    catalogRevision: row.catalog_revision,
    raw: row.result_json,
    invalid: row.invalid === 1,
  };
}
