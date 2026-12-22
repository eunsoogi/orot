import {
  healthPeriodTriggerNames,
  replaceTriggerDefinition,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { setupSavedBookmarkIncarnations } from './savedBookmarkIncarnations';
import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import {
  jsonValueChangedPredicate,
  memoryContentChangedPredicate,
} from './memoryContentChange';
import { setupVisitQuestionGeneratedSourceGuards } from './visitQuestionGeneratedSources';
import { markEditedSummaries } from './conversationSourceWithdrawals';
import {
  reportSourceEdited,
  setupSavedReportSourceEdits,
} from './savedReportSourceEdits';
import { generatedSummaryDescendants } from './generatedArtifactDescendants';
import { setupStandaloneSummaryBodyReceipts } from './standaloneSummaryBodyReceipts';
import {
  completeSummaries,
  completeSummaryDeletion,
} from './summaryDeletionPolicy';
import { setupSummaryCatalogRevisions } from './summaryCatalogRevisions';

// Outer UPSERT conflict handling overrides OR IGNORE inside triggers; filter duplicates explicitly.
const mark = (
  select: string,
) => `INSERT INTO conversation_invalid_summaries (id)
  SELECT DISTINCT candidate.id FROM (${select}) candidate
  WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries existing WHERE existing.id = candidate.id);`;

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
    ${mark('SELECT OLD.id AS id')} END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS summary_parent_removed_fence AFTER DELETE ON symptom_summary_runs BEGIN
    ${mark('SELECT OLD.id AS id')} END`);
  // Compute all summary descendants in one statement even when recursive triggers are disabled.
  const descendants = generatedSummaryDescendants('generated_summary');
  // An edited or deleted record keeps the saved text of the whole chain and
  // only passes the closing marker on. Every other marker still removes the chain.
  const marked = generatedSummaryDescendants('generated_summary', 'NEW.id');
  const edited = reportSourceEdited('generated_summary', 'NEW.id');
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER summary_generated_parent_invalidated AFTER INSERT ON conversation_invalid_summaries BEGIN
    DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND NOT ${edited} AND id IN (${marked});
    ${markEditedSummaries(`SELECT id FROM (${marked}) WHERE ${edited}`)} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER summary_generated_parent_removed AFTER DELETE ON symptom_summary_runs BEGIN
    DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (${descendants}); END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER summary_generated_parent_changed AFTER UPDATE ON symptom_summary_runs
    WHEN OLD.id IS NOT NEW.id OR OLD.created_at IS NOT NEW.created_at OR OLD.model_name IS NOT NEW.model_name OR OLD.result_json IS NOT NEW.result_json BEGIN
    DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (${descendants}); END`,
  );
  for (const [kind, { table }] of Object.entries(STORAGE_TABLES)) {
    await markOnSourceEdit(
      tx,
      `summary_parent_source_changed_${kind}`,
      `UPDATE ON ${table}
      WHEN OLD.id IS NOT NEW.id OR ${jsonValueChangedPredicate('OLD.payload_json', 'NEW.payload_json')}`,
      `record_kind = '${kind}' AND record_id = OLD.id`,
    );
  }
  // The deletion of a symptom first commits this fence, then removes the row.
  await markOnSourceEdit(
    tx,
    'summary_parent_symptom_fenced',
    'INSERT ON legacy_symptom_deleted',
    `summary_id IN (${completeSummaries("SELECT summary_id FROM symptom_summary_sources WHERE record_kind = 'symptom_entry' AND record_id = NEW.id")})`,
  );
  await markOnSourceEdit(
    tx,
    'summary_parent_memory_changed',
    `UPDATE ON agent_memory_records WHEN ${memoryContentChangedPredicate()}`,
    "record_kind = 'reviewed_memory' AND record_id = OLD.id",
    'OLD.id IS NEW.id',
  );
  // A correction adds a successor and keeps the cited original row.
  await markOnSourceEdit(
    tx,
    'summary_parent_manual_corrected',
    'INSERT ON manual_history_entries WHEN NEW.supersedes_id IS NOT NULL',
    "record_kind = 'manual_history' AND record_id = NEW.supersedes_id",
  );
  await markOnSourceEdit(
    tx,
    'summary_parent_manual_changed',
    `UPDATE ON manual_history_entries
    WHEN OLD.id IS NOT NEW.id OR ${jsonValueChangedPredicate('OLD.payload_json', 'NEW.payload_json')}`,
    "record_kind = 'manual_history' AND record_id = OLD.id",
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
  for (const event of ['INSERT', 'UPDATE'])
    await markOnSourceEdit(
      tx,
      `summary_parent_source_stale_${event.toLowerCase()}`,
      `${event} ON transcript_artifact_staleness`,
      'record_kind = NEW.artifact_kind AND record_id = NEW.artifact_id',
    );
}

/** Mark the summaries that cite an edited source, with the receipt that keeps
 * them readable. A memory earns it only while its own row stays (`sameRow`),
 * because a removed memory still removes them. */
async function markOnSourceEdit(
  tx: SqlExecutor,
  name: string,
  event: string,
  cited: string,
  sameRow = '1',
) {
  const citing = `SELECT summary_id AS id FROM symptom_summary_sources WHERE ${cited}`;
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER ${name} AFTER ${event} BEGIN
    ${markEditedSummaries(`${citing} AND ${sameRow}`)}
    ${mark(citing)} END`,
  );
}
