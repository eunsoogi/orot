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
  visiblePeriodSummarySources,
} from './symptomSummaryQuarantine';
import {
  currentDailySummary,
  summaryBody,
  summaryHistory,
  summaryPresentation,
} from '../generatedReports/summaryCatalogProjection';

export const recentSummaryTable = 'recent_summary_catalog_v3';
export const recentSummaryFill = 'recent_summary_catalog_fill_v3';
const columns = 'id,created_at,rank,presentation,body_ok,history_ok';
const validClock =
  "julianday(r.created_at) IS NOT NULL AND r.created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'";
const rank = localQueryTimestampKeyExpression(
  recentMaterialTimestampExpression('r.created_at'),
);

// Filter known list exclusions before writing the order index.
// Keep the live guard on reads as well. Only exact direct and period denials
// are reflected in the order index; reviewed-memory admission stays live.
const policyTables = new Set(['daily_report_revisions', 'daily_report_heads']);
const project = `SELECT r.id,r.created_at,${rank},${summaryPresentation},${summaryBody},(${summaryHistory})
  FROM symptom_summary_runs r LEFT JOIN daily_report_revisions d ON d.run_id=r.id
  WHERE CASE WHEN json_valid(r.result_json)
    THEN ${validClock} AND (d.run_id IS NOT NULL OR (${summaryBody}))
    ELSE 0 END
    AND (${currentDailySummary(policyTables, true)})
    AND (${visibleDirectSummarySources})
    AND (${visiblePeriodSummarySources})
    AND NOT EXISTS (SELECT 1 FROM summary_period_policy p
      WHERE p.summary_id=r.id AND p.status='quarantined')`;
const index: RecentCatalogIndex = {
  table: recentSummaryTable,
  fill: recentSummaryFill,
  source: 'symptom_summary_runs',
  columns,
  definition: `id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, rank TEXT NOT NULL,
    presentation TEXT, body_ok INTEGER, history_ok INTEGER`,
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
    // Denial only: reverse only the existing exact typed source edge, never
    // infer uncited inputs or materialize any protected access decision.
    {
      table: 'legacy_symptom_deleted',
      id: 'id',
      target: {
        column: 'id',
        source: 'r.id',
        relatedIds: symptom => `SELECT summary_id FROM symptom_summary_sources
          WHERE record_kind='symptom_entry' AND record_id=${symptom}
          UNION SELECT p.summary_id FROM symptom_summary_periods p
          JOIN symptom_entries h ON h.id=${symptom}
          WHERE (${matchingSummarySymptomPeriod('h')})`,
      },
    },
  ],
};
export const recentSummaryTriggers = recentCatalogTriggerNames(index);
export async function installRecentSummaryIndex(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('symptom_summary_runs','summary_period_policy','daily_report_revisions','daily_report_heads','legacy_symptom_deleted','symptom_summary_sources','symptom_summary_periods','symptom_entries')",
  );
  if (rows.length === 8) await installRecentCatalogIndex(tx, index);
}
export const advanceRecentSummaryIndex = (
  tx: SqlExecutor,
  current: () => boolean,
) => advanceRecentCatalogIndex(tx, index, current);
