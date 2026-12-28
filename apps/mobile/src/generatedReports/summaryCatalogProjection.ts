import { SAVED_REPORT_SOURCE_EDITS } from '../storage/savedReportSourceEdits';
import {
  dailyReportHistoricalBodies,
  historicalDailyBodyVisible,
} from '../storage/dailyReportHistoricalBodyQuery';
import { summaryCatalogRevisions } from '../storage/summaryCatalogRevisions';
import {
  savedBodyTime,
  savedBodyMarked,
  savedBodySourceReceipt,
  savedBodyStandaloneReceipt,
  savedBodyAdmitted,
  savedBodyDisplayTime,
} from '../storage/savedReportBodyAdmission';

export const summaryPresentation =
  "json_extract(r.result_json,'$.analysis.presentation')";
export const summaryBody = `(
  json_type(r.result_json,'$.analysis.hypotheses')='array'
  AND json_extract(r.result_json,'$.id')=r.id
  AND json_type(r.result_json,'$.sources')='array'
  AND json_type(r.result_json,'$.modelId')='text'
  AND json_type(r.result_json,'$.providerId')='text'
  AND (json_type(r.result_json,'$.analysis.presentation') IS NULL OR ${summaryPresentation}='symptom_summary'))`;
export const summaryHistory = savedBodyTime('d.run_id IS NOT NULL');

/** Both metadata projections share the live policy and exact removal stamp. Only the
 * protected feed may use body flags previously recorded by the source write. */
export function summaryCatalogProjection(
  tables: ReadonlySet<unknown>,
  feed: boolean,
  indexedSource?: string,
) {
  const indexed = indexedSource !== undefined;
  const presentation = indexed ? 'r.presentation' : summaryPresentation;
  const body = indexed ? 'r.body_ok' : summaryBody;
  const daily = tables.has('daily_report_revisions');
  // Only full Records may offer a physically saved standalone row whose
  // body cannot even identify its report kind. JSON inspection stays guarded.
  const recovery = !feed && !indexed;
  const damaged = `CASE ${daily ? 'WHEN d.run_id IS NOT NULL THEN 0' : ''}
    WHEN json_valid(r.result_json) THEN NOT COALESCE((${body}),0)
    ELSE 1 END`;
  const history = indexed
    ? 'r.history_ok'
    : savedBodyTime(daily ? 'd.run_id IS NOT NULL' : '0');
  const source = indexedSource ?? 'symptom_summary_runs';
  const membership = `(${daily ? 'd.run_id IS NOT NULL OR' : ''} (${body}))`;
  const listed = recovery
    ? `CASE WHEN (${damaged}) THEN 1 WHEN json_valid(r.result_json) THEN ${membership} ELSE 0 END`
    : `(${indexed ? '1' : 'json_valid(r.result_json)'}) AND ${membership}`;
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
  // A pending symptom deletion stops new use, not display. A store without
  // these tables still lists nothing in the feed.
  const summaryVisibility = !feed || summaryGuardTables ? '1' : '0';
  const currentDaily = currentDailySummary(tables, feed);
  const invalid = tables.has('conversation_invalid_summaries')
    ? savedBodyMarked
    : '1';
  const olderDaily = daily
    ? `(d.run_id IS NOT NULL AND ${tables.has('daily_report_heads') ? 'NOT EXISTS (SELECT 1 FROM daily_report_heads h WHERE h.active_run_id=d.run_id AND h.deleted=0 AND h.identity_key=d.identity_key AND h.revision=d.revision)' : '1'})`
    : '0';
  const receipt = tables.has(SAVED_REPORT_SOURCE_EDITS)
    ? savedBodySourceReceipt
    : '0';
  const standaloneReceipt =
    summaryGuardTables && tables.has('standalone_summary_body_receipts')
      ? `(${presentation} IS 'symptom_summary' AND ${savedBodyStandaloneReceipt})`
      : '0';
  const olderReceipt =
    daily &&
    versioned &&
    summaryGuardTables &&
    tables.has('conversation_invalid_summaries') &&
    tables.has('daily_report_heads') &&
    tables.has(dailyReportHistoricalBodies) &&
    tables.has(SAVED_REPORT_SOURCE_EDITS) &&
    tables.has('health_context_generation')
      ? `(${historicalDailyBodyVisible})`
      : '0';
  const readable = tables.has('summary_period_policy')
    ? savedBodyAdmitted(
        savedBodyDisplayTime(history, daily ? 'd.run_id IS NOT NULL' : '0'),
        `(${invalid} OR ${olderDaily})`,
        `CASE WHEN ${olderDaily} THEN ${olderReceipt} ELSE (${receipt} OR ${standaloneReceipt}) END`,
      )
    : '0';
  return `SELECT 'summary:'||r.id AS key,r.id,'summary' AS origin,
    ${indexed ? 'r.rank AS rank,' : ''}
    CASE ${recovery ? `WHEN (${damaged}) THEN 'unavailable_summary' WHEN NOT json_valid(r.result_json) THEN NULL` : ''} ${daily ? "WHEN d.run_id IS NOT NULL THEN 'daily_report'" : ''}
      WHEN ${presentation}='symptom_summary' THEN 'health_summary'
      ELSE 'possibilities' END AS kind,r.created_at AS createdAt,
    ${recovery ? `CASE WHEN (${damaged}) OR NOT json_valid(r.result_json) THEN 1 ELSE NOT COALESCE((${readable}),0) END` : `NOT COALESCE((${readable}),0)`} AS unavailable,
    ${removalVersion} AS removalVersion
    FROM ${source} r ${daily ? 'LEFT JOIN daily_report_revisions d ON d.run_id=r.id' : ''}
    ${versioned ? `LEFT JOIN ${summaryCatalogRevisions} v ON v.summary_id=r.id` : ''}
    WHERE (${summaryVisibility}) AND (${currentDaily}) AND (${listed})`;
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
