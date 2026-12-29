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
import { retireTriggerDefinitions } from './triggerDefinition';
import {
  currentDailySummary,
  summaryBody,
  summaryHistory,
  summaryPresentation,
} from '../generatedReports/summaryCatalogProjection';

export const recentSummaryTable = 'recent_summary_catalog_v8';
export const recentSummaryFill = 'recent_summary_catalog_fill_v8';
const columns = 'id,created_at,rank,presentation,body_ok,history_ok';
const validClock =
  "julianday(r.created_at) IS NOT NULL AND r.created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'";
const rank = localQueryTimestampKeyExpression(
  recentMaterialTimestampExpression('r.created_at'),
);

// Only the run's own row and its policy decide whether it is listed. A pending
// symptom deletion keeps it: that stops new use, not display.
const policyTables = new Set(['daily_report_revisions', 'daily_report_heads']);
const project = `SELECT r.id,r.created_at,${rank},${summaryPresentation},${summaryBody},(${summaryHistory})
  FROM symptom_summary_runs r LEFT JOIN daily_report_revisions d ON d.run_id=r.id
  WHERE CASE WHEN json_valid(r.result_json)
    THEN ${validClock} AND (d.run_id IS NOT NULL OR (${summaryBody}))
    ELSE 0 END
    AND (${currentDailySummary(policyTables, true)})`;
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
  ],
};
export const recentSummaryTriggers = recentCatalogTriggerNames(index);
export async function installRecentSummaryIndex(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('symptom_summary_runs','summary_period_policy','daily_report_revisions','daily_report_heads')",
  );
  if (rows.length !== 4) return;
  await retirePriorIndex(tx);
  await installRecentCatalogIndex(tx, index);
}

/** Earlier builds' indexes denied results that cite a deleted symptom (v4),
 * whose period is unverified (v5) or that a pending symptom deletion touches
 * (v6). They are only caches of row metadata, so their writers and rows go
 * once. Every trigger name starts with its table's name. */
async function retirePriorIndex(tx: SqlExecutor) {
  for (const version of ['_v4', '_v5', '_v6', '_v7']) {
    const prior = (name: string) => name.replace('_v8', version);
    const { rows } = await tx.execute(
      "SELECT type, name FROM sqlite_master WHERE (type='table' AND name=?1) OR (type='trigger' AND substr(name, 1, length(?1) + 1)=?1 || '_')",
      [prior(recentSummaryTable)],
    );
    if (!rows.length) continue;
    await retireTriggerDefinitions(
      tx,
      rows.filter(row => row.type === 'trigger').map(row => String(row.name)),
    );
    for (const table of [recentSummaryTable, recentSummaryFill])
      await tx.execute(`DROP TABLE IF EXISTS ${prior(table)}`);
  }
}
export const advanceRecentSummaryIndex = (
  tx: SqlExecutor,
  current: () => boolean,
) => advanceRecentCatalogIndex(tx, index, current);
