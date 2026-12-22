import type { SqlExecutor } from '@orot/storage';
import { generatedSummaryDescendants } from '../generatedArtifactDescendants';
import { healthPeriodDeletionGuards } from '../healthPeriodContributorGuards';
import { jsonValueChangedPredicate } from '../memoryContentChange';
import { completeSummaryDeletion } from '../summaryDeletionPolicy';

const mark = (
  select: string,
) => `INSERT INTO conversation_invalid_summaries (id)
  SELECT DISTINCT candidate.id FROM (${select}) candidate
  WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries existing WHERE existing.id = candidate.id);`;

/** Return a synthetic database to the format of the builds that closed a saved
 * result with nothing but a marker: no display receipts, and the rules that
 * those builds installed. The oldest ones also closed a summary whenever a row
 * was added inside its period (`addedInPeriod`). The next opening is then an
 * upgrade, as on a device. */
export async function restoreOlderReportFormat(
  db: SqlExecutor,
  addedInPeriod = false,
) {
  const { rows } = await db.execute(
    `SELECT name FROM sqlite_master WHERE type = 'trigger' AND (
      sql LIKE '%saved_report_source_edits%' OR sql LIKE '%older_saved_report_closures_opened%')`,
  );
  for (const row of rows) await db.execute(`DROP TRIGGER ${String(row.name)}`);
  for (const table of [
    'saved_report_source_edits',
    'older_saved_report_closures_opened',
    'older_saved_report_closures_opened_v2',
  ])
    await db.execute(`DROP TABLE IF EXISTS ${table}`);
  await db.execute(`CREATE TRIGGER summary_generated_parent_invalidated AFTER INSERT ON conversation_invalid_summaries BEGIN
    DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (${generatedSummaryDescendants('generated_summary', 'NEW.id')}); END`);
  const cited =
    "SELECT summary_id AS id FROM symptom_summary_sources WHERE record_kind = 'health_observation' AND record_id = OLD.id";
  await db.execute(`CREATE TRIGGER summary_parent_source_changed_health_observation AFTER UPDATE ON health_observations
    WHEN OLD.id IS NOT NEW.id OR ${jsonValueChangedPredicate('OLD.payload_json', 'NEW.payload_json')} BEGIN
    ${mark(cited)} END`);
  await db.execute(`CREATE TRIGGER summary_source_deleted_health_observation AFTER DELETE ON health_observations BEGIN
    DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (${cited}); END`);
  if (addedInPeriod)
    await db.execute(`CREATE TRIGGER summary_parent_period_added_health_observations AFTER INSERT ON health_observations BEGIN
      ${mark(`SELECT p.summary_id AS id FROM symptom_summary_periods p WHERE ${healthPeriodDeletionGuards().health_observations!.replaceAll('OLD.', 'NEW.')}`)} END`);
}

/** Forget that the periods of the saved summaries were verified, and record a
 * deletion since. The next opening then finds them unverifiable. */
export async function leavePeriodsUnverified(db: SqlExecutor) {
  await db.execute('DELETE FROM summary_period_policy');
  await db.execute(
    'UPDATE health_context_generation SET deletions = deletions + 1, mutations = mutations + 1 WHERE singleton = 1',
  );
}
