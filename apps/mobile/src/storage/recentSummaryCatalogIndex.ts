import {
  advanceRecentCatalogIndex,
  installRecentCatalogIndex,
  recentCatalogTriggerNames,
  type RecentCatalogIndex,
} from './recentCatalogIndex';
import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { recentMaterialTimestampExpression } from '../generatedReports/recentMaterialTimestamp';
import {
  matchingSummarySymptomPeriod,
  visibleDirectSummarySources,
  indexedReviewedSummarySources,
  safeReviewedMemoryBody,
  reviewedMemoryFollowsSymptom,
  visiblePeriodSummarySources,
} from './symptomSummaryQuarantine';
import {
  currentDailySummary,
  summaryBody,
  summaryHistory,
  summaryPresentation,
} from '../generatedReports/summaryCatalogProjection';

export const recentSummaryTable = 'recent_summary_catalog_v4';
export const recentSummaryFill = 'recent_summary_catalog_fill_v4';
const columns =
  'id,created_at,rank,presentation,body_ok,history_ok,reviewed_ok';
const validClock =
  "julianday(r.created_at) IS NOT NULL AND r.created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'";
const rank = localQueryTimestampKeyExpression(
  recentMaterialTimestampExpression('r.created_at'),
);

// Direct and period denials omit exact index rows. Reviewed-memory denials
// use a leading sort key so a shared withdrawn memory cannot force a long
// prefix scan. The live source/owner checks still decide list and tap access.
const policyTables = new Set(['daily_report_revisions', 'daily_report_heads']);
const project = `SELECT r.id,r.created_at,${rank},${summaryPresentation},${summaryBody},(${summaryHistory}),(${indexedReviewedSummarySources})
  FROM symptom_summary_runs r LEFT JOIN daily_report_revisions d ON d.run_id=r.id
  WHERE CASE WHEN json_valid(r.result_json)
    THEN ${validClock} AND (d.run_id IS NOT NULL OR (${summaryBody}))
    ELSE 0 END
    AND (${currentDailySummary(policyTables, true)})
    AND (${visibleDirectSummarySources})
    AND (${visiblePeriodSummarySources})
    AND NOT EXISTS (SELECT 1 FROM summary_period_policy p
      WHERE p.summary_id=r.id AND p.status='quarantined')`;
const provenance = (row: string, field: string) =>
  `json_extract(${safeReviewedMemoryBody(row + '.record_json')},'$.meta.provenance.${field}')`;
const reviewColumn = 'reviewed_ok';
const cachedReview = {
  field: reviewColumn,
  expression: indexedReviewedSummarySources.replaceAll(
    'r.id',
    recentSummaryTable + '.id',
  ),
};
const newMemoryBody = safeReviewedMemoryBody('NEW.record_json');
const indexedMemoryWitness = {
  ...cachedReview,
  // Once this exact memory has a live denial, every row it owns is denied.
  // SQLite can evaluate the row-independent predicate once for the fan-out.
  newExpression: `CASE WHEN EXISTS (
      SELECT 1 FROM json_each(${newMemoryBody},'$.meta.provenance.sourceIds') i
      JOIN legacy_symptom_deleted d ON d.id=i.value
      WHERE ${reviewedMemoryFollowsSymptom(newMemoryBody, 'd.id')}
    ) THEN 0 ELSE (${cachedReview.expression}) END`,
};
const reviewedBySymptom = (
  symptom: string,
) => `SELECT s.summary_id FROM symptom_summary_sources s
  WHERE s.record_kind='reviewed_memory' AND s.record_id IN (
    SELECT m.id FROM agent_memory_records m
    WHERE m.id IN (SELECT record_id FROM symptom_summary_sources WHERE record_kind='reviewed_memory')
    AND EXISTS (SELECT 1 FROM json_each(${safeReviewedMemoryBody('m.record_json')},'$.meta.provenance.sourceIds') src
      WHERE src.value=${symptom}) AND ${reviewedMemoryFollowsSymptom(safeReviewedMemoryBody('m.record_json'), symptom)}
  )`;
const index: RecentCatalogIndex = {
  table: recentSummaryTable,
  fill: recentSummaryFill,
  source: 'symptom_summary_runs',
  columns,
  definition: `id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, rank TEXT NOT NULL,
    presentation TEXT, body_ok INTEGER, history_ok INTEGER, reviewed_ok INTEGER NOT NULL CHECK(reviewed_ok IN (0,1))`,
  order: 'reviewed_ok,rank DESC,id COLLATE BINARY DESC',
  projection: project,
  id: 'r.id',
  sources: [
    { table: 'symptom_summary_runs', id: 'id' },
    { table: 'summary_period_policy', id: 'summary_id' },
    { table: 'daily_report_revisions', id: 'run_id' },
    { table: 'daily_report_heads', id: 'active_run_id' },
    { table: 'symptom_summary_sources', id: 'summary_id' },
    { table: 'symptom_summary_periods', id: 'summary_id' },
    {
      table: 'symptom_entries',
      id: 'id',
      target: {
        column: 'id',
        source: 'r.id',
        relatedIds: (
          symptom,
          row,
        ) => `SELECT summary_id FROM symptom_summary_periods p
          WHERE EXISTS (SELECT 1 FROM legacy_symptom_deleted d WHERE d.id=${symptom})
            AND (${matchingSummarySymptomPeriod(row)})`,
      },
    },
    {
      table: 'agent_memory_records',
      id: 'id',
      updateCached: indexedMemoryWitness,
      updateWhen: `OLD.id IS NOT NEW.id OR ${provenance('OLD', 'sourceIds')} IS NOT ${provenance('NEW', 'sourceIds')}
        OR ${provenance('OLD', 'sourceReferences')} IS NOT ${provenance('NEW', 'sourceReferences')}`,
      target: {
        column: 'id',
        source: 'r.id',
        relatedIds: (memory) => `SELECT summary_id FROM symptom_summary_sources
          WHERE record_kind='reviewed_memory' AND record_id=${memory}`,
      },
    },
    // Denial only: reverse only the existing exact typed source edge, never
    // infer uncited inputs or materialize any protected access decision.
    {
      table: 'legacy_symptom_deleted',
      id: 'id',
      denyOnInsert: true,
      target: {
        column: 'id',
        source: 'r.id',
        relatedIds: (symptom) => `SELECT summary_id FROM symptom_summary_sources
          WHERE record_kind='symptom_entry' AND record_id=${symptom}
          UNION SELECT p.summary_id FROM symptom_summary_periods p
          JOIN symptom_entries h ON h.id=${symptom}
          WHERE (${matchingSummarySymptomPeriod('h')})`,
      },
    },
    {
      table: 'legacy_symptom_deleted',
      triggerKey: 'reviewed',
      id: 'id',
      updateCached: { ...cachedReview, denyOnInsert: true },
      target: { column: 'id', source: 'r.id', relatedIds: reviewedBySymptom },
    },
  ],
};
export const recentSummaryTriggers = recentCatalogTriggerNames(index);
export async function installRecentSummaryIndex(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('symptom_summary_runs','summary_period_policy','daily_report_revisions','daily_report_heads','legacy_symptom_deleted','symptom_summary_sources','symptom_summary_periods','symptom_entries','agent_memory_records')",
  );
  if (rows.length === 9) await installRecentCatalogIndex(tx, index);
}
export const advanceRecentSummaryIndex = (
  tx: SqlExecutor,
  current: () => boolean,
) => advanceRecentCatalogIndex(tx, index, current);
