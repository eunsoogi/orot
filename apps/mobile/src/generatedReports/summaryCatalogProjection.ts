import {
  reportSourceEdited,
  SAVED_REPORT_SOURCE_EDITS,
} from '../storage/savedReportSourceEdits';
import {
  visibleIndexedSummary,
  visibleSummary,
} from '../storage/symptomSummaryQuarantine';
import {
  dailyReportHistoricalBodies,
  historicalDailyBodyVisible,
} from '../storage/dailyReportHistoricalBodyQuery';
import { summaryCatalogRevisions } from '../storage/summaryCatalogRevisions';

export const summaryPresentation =
  "json_extract(r.result_json,'$.analysis.presentation')";
export const summaryBody = `(
  json_type(r.result_json,'$.analysis.hypotheses')='array'
  AND json_extract(r.result_json,'$.id')=r.id
  AND json_type(r.result_json,'$.sources')='array'
  AND json_type(r.result_json,'$.modelId')='text'
  AND json_type(r.result_json,'$.providerId')='text'
  AND (json_type(r.result_json,'$.analysis.presentation') IS NULL OR ${summaryPresentation}='symptom_summary'))`;
export const summaryHistory = `json_extract(r.result_json, '$.inputLineage') = 'complete'
  AND json_extract(r.result_json, '$.createdAt') = r.created_at`;

/** Both metadata projections share the live policy and exact removal stamp. Only the
 * protected feed may use body flags previously recorded by the source write. */
export function summaryCatalogProjection(
  tables: ReadonlySet<unknown>,
  feed: boolean,
  indexed = false,
) {
  const presentation = indexed ? 'r.presentation' : summaryPresentation;
  const body = indexed ? 'r.body_ok' : summaryBody;
  const history = indexed ? 'r.history_ok' : summaryHistory;
  const source = indexed ? 'recent_summary_catalog_v6' : 'symptom_summary_runs';
  const visible = indexed ? visibleIndexedSummary : visibleSummary;
  const daily = tables.has('daily_report_revisions');
  const versioned = tables.has(summaryCatalogRevisions);
  const removalVersion = versioned
    ? daily
      ? 'CASE WHEN d.run_id IS NOT NULL THEN json_array(COALESCE(v.revision,0),d.identity_key,d.revision) ELSE CAST(COALESCE(v.revision,0) AS TEXT) END'
      : 'CAST(COALESCE(v.revision,0) AS TEXT)'
    : 'NULL';
  const summaryGuardTables = [
    'symptom_summary_sources',
    'legacy_symptom_deleted',
    'agent_memory_records',
    'symptom_summary_periods',
    'symptom_entries',
  ].every(table => tables.has(table));
  const summaryVisibility = !feed ? '1' : summaryGuardTables ? visible : '0';
  const currentDaily = currentDailySummary(tables, feed);
  const invalid = tables.has('conversation_invalid_summaries')
    ? 'EXISTS(SELECT 1 FROM conversation_invalid_summaries i WHERE i.id=r.id)'
    : '1';
  // A change marker set after saving never withdraws a saved Disease
  // Possibility or the active daily report from the list: they are shown
  // as saved. A superseded daily run keeps its tombstone; deleted rows leave
  // the list on write.
  const savedAsSaved = `(${presentation} IS 'symptom_summary'${
    daily
      ? ` OR (d.run_id IS NOT NULL AND ${
          tables.has('daily_report_heads')
            ? 'NOT EXISTS (SELECT 1 FROM daily_report_heads h WHERE h.active_run_id=d.run_id AND h.deleted=0 AND h.identity_key=d.identity_key AND h.revision=d.revision)'
            : '1'
        })`
      : ''
  }${
    // The recent feed also needs the receipt that the text is only out of
    // date: a rewritten row has none and is not offered as a recent result.
    !feed
      ? ''
      : tables.has(SAVED_REPORT_SOURCE_EDITS)
        ? ` OR NOT ${reportSourceEdited('generated_summary', 'r.id')}`
        : ' OR 1'
  })`;
  // An unverified period stops new use, not display. Without known inputs the
  // detail has no body to open, so that row stays unavailable.
  const quarantine = tables.has('summary_period_policy')
    ? `(EXISTS(SELECT 1 FROM summary_period_policy p WHERE p.summary_id=r.id AND p.status='quarantined') AND NOT COALESCE((${history}),0))`
    : '1';
  // Metadata only: a positive reason from the original protected append may
  // keep this exact historical row selectable. The detail still requires a
  // current owner/lock witness and rereads the exact body; no link is admitted.
  const readableHistory =
    daily &&
    summaryGuardTables &&
    tables.has('conversation_invalid_summaries') &&
    tables.has('summary_period_policy') &&
    tables.has('standalone_summary_body_receipts')
      ? `d.run_id IS NULL
        AND ${presentation} = 'symptom_summary'
        AND (${history})
        AND EXISTS (SELECT 1 FROM summary_period_policy p WHERE p.summary_id=r.id)
        AND (EXISTS (SELECT 1 FROM standalone_summary_body_receipts b WHERE b.summary_id=r.id AND b.source_revision=1)${tables.has(SAVED_REPORT_SOURCE_EDITS) ? ` OR ${reportSourceEdited('generated_summary', 'r.id')}` : ''})
        AND (${visible})`
      : '0';
  // Full Records alone can re-open an exact, prospectively retained run.
  // Keep the active-only ordinary and indexed Recent projections unchanged.
  const readableBody =
    !feed &&
    !indexed &&
    daily &&
    versioned &&
    summaryGuardTables &&
    tables.has('conversation_invalid_summaries') &&
    tables.has(dailyReportHistoricalBodies) &&
    tables.has(SAVED_REPORT_SOURCE_EDITS) &&
    tables.has('health_context_generation')
      ? `(${readableHistory}) OR (d.run_id IS NOT NULL AND (${historicalDailyBodyVisible}) AND (${visible}))`
      : readableHistory;
  return `SELECT 'summary:'||r.id AS key,r.id,'summary' AS origin,
    ${indexed ? 'r.rank AS rank,' : ''}
    CASE ${daily ? "WHEN d.run_id IS NOT NULL THEN 'daily_report'" : ''}
      WHEN ${presentation}='symptom_summary' THEN 'health_summary'
      ELSE 'possibilities' END AS kind,r.created_at AS createdAt,
    ((${invalid}) AND ${savedAsSaved} AND NOT COALESCE((${readableBody}), 0)) OR (${quarantine}) AS unavailable,
    ${removalVersion} AS removalVersion
    FROM ${source} r ${daily ? 'LEFT JOIN daily_report_revisions d ON d.run_id=r.id' : ''}
    ${versioned ? `LEFT JOIN ${summaryCatalogRevisions} v ON v.summary_id=r.id` : ''}
    WHERE (${summaryVisibility}) AND (${currentDaily}) AND (${indexed ? 'r.reviewed_ok=1' : 'json_valid(r.result_json)'}) AND (
      ${daily ? 'd.run_id IS NOT NULL OR' : ''}
    (${body}))`;
}

/** Permanent list membership rules shared by materialization and read-time defense. */
export function currentDailySummary(
  tables: ReadonlySet<unknown>,
  feed: boolean,
) {
  const daily = tables.has('daily_report_revisions');
  return !feed || !daily
    ? '1'
    : tables.has('daily_report_heads')
      ? '(d.run_id IS NULL OR EXISTS (SELECT 1 FROM daily_report_heads h WHERE h.active_run_id=d.run_id AND h.deleted=0 AND h.identity_key=d.identity_key AND h.revision=d.revision))'
      : 'd.run_id IS NULL';
}
