import {
  healthPeriodTriggerNames,
  replaceTriggerDefinition,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { setupSavedBookmarkIncarnations } from './savedBookmarkIncarnations';
import type { SqlExecutor } from '@orot/storage';
import { citedRecordEdits, summariesCiting } from './citedSourceChanges';
import { setupVisitQuestionGeneratedSourceGuards } from './visitQuestionGeneratedSources';
import { markEditedSummaries } from './conversationSourceWithdrawals';
import {
  reportSourceEdited,
  setupSavedReportSourceEdits,
} from './savedReportSourceEdits';
import { generatedSummaryDescendants } from './generatedArtifactDescendants';
import { setupStandaloneSummaryBodyReceipts } from './standaloneSummaryBodyReceipts';
import { completeSummaries } from './summaryDeletionPolicy';
import { removeSummaries } from './rewrittenResultRemoval';
import { setupSummaryCatalogRevisions } from './summaryCatalogRevisions';

const mark = `INSERT INTO conversation_invalid_summaries (id)
  SELECT OLD.id WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries existing WHERE existing.id = OLD.id);`;

/** Remember source revisions that changed even if a later edit restores the old value. */
export async function setupSummaryParentMutationGuards(tx: SqlExecutor) {
  // Before any list can open on restart, attach old existing bookmark owners.
  await setupSavedBookmarkIncarnations(tx);
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_invalid_summaries (id TEXT PRIMARY KEY NOT NULL)',
  );
  await setupSavedReportSourceEdits(tx);
  await setupVisitQuestionGeneratedSourceGuards(tx);
  await setupStandaloneSummaryBodyReceipts(tx);
  await setupSummaryCatalogRevisions(tx);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS summary_parent_revision_changed AFTER UPDATE ON symptom_summary_runs
    WHEN OLD.id IS NOT NEW.id OR OLD.created_at IS NOT NEW.created_at OR OLD.model_name IS NOT NEW.model_name OR OLD.result_json IS NOT NEW.result_json BEGIN
    ${mark} END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS summary_parent_removed_fence AFTER DELETE ON symptom_summary_runs BEGIN
    ${mark} END`);
  // Compute all summary descendants in one statement even when recursive triggers are disabled.
  const descendants = generatedSummaryDescendants('generated_summary');
  // An edited or deleted record keeps the saved text of the whole chain and
  // only passes the closing marker on. So does a deleted parent, below. The
  // marker of a parent that was rewritten still removes the chain.
  const marked = generatedSummaryDescendants('generated_summary', 'NEW.id');
  const edited = reportSourceEdited('generated_summary', 'NEW.id');
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER summary_generated_parent_invalidated AFTER INSERT ON conversation_invalid_summaries BEGIN
    ${removeSummaries(`SELECT id FROM (${marked}) WHERE NOT ${edited}
      AND EXISTS (SELECT 1 FROM symptom_summary_runs parent WHERE parent.id = NEW.id)`)}
    ${markEditedSummaries(`SELECT id FROM (${marked}) WHERE ${edited}`)} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER summary_generated_parent_removed AFTER DELETE ON symptom_summary_runs BEGIN
    ${markEditedSummaries(completeSummaries(descendants))} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER summary_generated_parent_changed AFTER UPDATE ON symptom_summary_runs
    WHEN OLD.id IS NOT NEW.id OR OLD.created_at IS NOT NEW.created_at OR OLD.model_name IS NOT NEW.model_name OR OLD.result_json IS NOT NEW.result_json BEGIN
    ${removeSummaries(descendants)} END`,
  );
  // Mark the summaries that cite an edited record, with the receipt that keeps
  // them readable.
  for (const { name, event, when, cited } of citedRecordEdits)
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER ${name} AFTER ${event}${when ? `\n      WHEN ${when}` : ''} BEGIN
    ${markEditedSummaries(summariesCiting(cited))} END`,
    );
  // A Summary's period changing (an added, edited or corrected row that
  // only falls inside it) no longer invalidates results built on it.
  await retireTriggerDefinitions(tx, [
    ...healthPeriodTriggerNames('summary_parent_period_added_', ['']),
    ...healthPeriodTriggerNames('summary_parent_period_changed_', ['']),
    ...healthPeriodTriggerNames('summary_parent_period_stale_', [
      '_insert',
      '_update',
    ]),
  ]);
}
