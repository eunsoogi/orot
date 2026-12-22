import { setupConversationTimelineIndexes } from './conversationTimelineQuery';
import { setupReportDocumentNotices } from './reportDocumentNotices';
import { conversationParentMutationTriggers } from './conversationParentMutationTriggers';
import {
  replaceTriggerDefinition,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { setupConversationRecordGuards } from './conversationRecordGuards';
import {
  reportSourceEdited,
  setupSavedReportSourceEdits,
} from './savedReportSourceEdits';
import {
  removeUncommittedAnswers,
  retainBuiltResults,
  retainCitingReports,
  setupConversationSourceWithdrawals,
  setupMarkedSummaryAnswers,
} from './conversationSourceWithdrawals';
import { installAuthoredMemoryRetirementCleanup } from './authoredMemoryRetirementSchema';
import { setupSavedGeneratedReportReferences } from './savedGeneratedReportReferences';
import { type SqlExecutor } from '@orot/storage';
import { ensureHealthContextGeneration } from '../healthEvidence/healthContext/generation';
import { healthPeriodDeletionGuards } from './healthPeriodDependencies';
import { ensureConversationPeriodCutoff } from './conversationPeriodCutoff';
import { setupConversationPeriodGuards } from './conversationPeriodGuards';
import {
  indexedMarkerPeriodTables,
  markerPeriodContributorMatches,
} from './markerPeriodContributors';
import { setupVisitQuestionGeneratedSourceGuards } from './visitQuestionGeneratedSources';
import {
  generatedConversationDescendants,
  generatedSummaryDescendants,
} from './generatedArtifactDescendants';
import { removeSummaries } from './rewrittenResultRemoval';
import { setupResearchArtifactGuards } from './researchArtifactGuards';
import { setupResearchInputGuards } from './researchInputGuards';
import { setupConversationToolGuards } from './conversationToolGuards';
import { setupToolPeriodPolicy } from './legacyToolPeriodQuarantine';
import {
  ensureTypedDeletionMarkers,
  markerMatchesArtifactSource,
} from './typedDeletionMarkers';
import { setupConversationTaskCards } from './conversationTaskCards';
import { setupConversationDerivedIndexes } from './conversationDerivedIndexes';
import { setupConversationRequests } from './conversationRequestSchema';
import { setupOrdinaryConversationMemoryNotes } from './ordinaryConversationMemoryNoteSchema';
import { setupDirectPhotoReplies } from './conversationDirectPhotoReplies';
import { setupConversationPreviewSchema } from './conversationPreviewSchema';
import { setupConversationPromptCheckpoints } from './conversationPromptCheckpointSchema';

/** Install dependency cleanup in the same encrypted store as records and retained output. */
export async function setupConversationArtifactSchema(tx: SqlExecutor) {
  await ensureTypedDeletionMarkers(tx);
  await ensureHealthContextGeneration(tx);
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_artifact_generation (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), generation INTEGER NOT NULL)',
  );
  await tx.execute(
    'INSERT OR IGNORE INTO conversation_artifact_generation VALUES (1, 0)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_artifact_sessions (id TEXT PRIMARY KEY NOT NULL, generation INTEGER NOT NULL)',
  );
  const columns = await tx.execute(
    'PRAGMA table_info(conversation_artifact_sessions)',
  );
  if (!columns.rows.some(row => row.name === 'hidden'))
    await tx.execute(
      'ALTER TABLE conversation_artifact_sessions ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0',
    );
  if (!columns.rows.some(row => row.name === 'version'))
    await tx.execute(
      'ALTER TABLE conversation_artifact_sessions ADD COLUMN version INTEGER NOT NULL DEFAULT 0',
    );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_artifact_removed_sessions (id TEXT PRIMARY KEY NOT NULL)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_artifacts (id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, created_at TEXT NOT NULL, result_json TEXT NOT NULL)',
  );
  await installAuthoredMemoryRetirementCleanup(tx);
  await setupConversationRequests(tx);
  await setupOrdinaryConversationMemoryNotes(tx);
  await setupConversationTaskCards(tx);
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_artifacts_order ON conversation_artifacts (session_id, created_at DESC, id DESC)',
  );
  // Calls may precede a validated answer; keep them session-owned across interrupted turns.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_tool_events (session_id TEXT NOT NULL, message_id TEXT NOT NULL, created_at TEXT NOT NULL, run_id TEXT NOT NULL, call_id TEXT NOT NULL, event_json TEXT NOT NULL, PRIMARY KEY (session_id, run_id, call_id))',
  );
  await setupConversationTimelineIndexes(tx);
  // Install the call retirement guard with the owning schema, not during source reads.
  await setupToolPeriodPolicy(tx);
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_tool_lineage (session_id TEXT NOT NULL, run_id TEXT NOT NULL, call_id TEXT NOT NULL, sources_json TEXT NOT NULL, PRIMARY KEY (session_id, run_id, call_id))',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_tool_removed_calls (session_id TEXT NOT NULL, run_id TEXT NOT NULL, call_id TEXT NOT NULL, PRIMARY KEY (session_id, run_id, call_id))',
  );
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS conversation_tool_call_removed AFTER DELETE ON conversation_tool_events BEGIN INSERT OR IGNORE INTO conversation_tool_removed_calls VALUES (OLD.session_id, OLD.run_id, OLD.call_id); END',
  );
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS conversation_tool_lineage_removed AFTER DELETE ON conversation_tool_events BEGIN DELETE FROM conversation_tool_lineage WHERE session_id = OLD.session_id AND run_id = OLD.run_id AND call_id = OLD.call_id; END',
  );
  await replaceTriggerDefinition(
    tx,
    'CREATE TRIGGER conversation_tool_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN DELETE FROM conversation_tool_events WHERE session_id = OLD.id; DELETE FROM conversation_tool_removed_calls WHERE session_id = OLD.id; END',
  );
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS conversation_tool_artifact_removed AFTER DELETE ON conversation_artifacts BEGIN DELETE FROM conversation_tool_events WHERE session_id = OLD.session_id AND message_id = OLD.id; END',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_artifact_sources (artifact_id TEXT NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY (artifact_id, record_kind, record_id))',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_invalid_parents (id TEXT PRIMARY KEY NOT NULL)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_deleted_artifacts (id TEXT PRIMARY KEY NOT NULL)',
  );
  await setupDirectPhotoReplies(tx);
  // Keep the existing canonical parent mutation and replay fences.
  for (const sql of conversationParentMutationTriggers)
    await replaceTriggerDefinition(tx, sql);
  // Both catalogs share one encrypted database; creating the compatible base table lets either open first.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS symptom_summary_runs (id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, model_name TEXT NOT NULL, result_json TEXT NOT NULL)',
  );
  // A deleted turn suppresses only its own orphan notice. Never copy the body
  // or infer an association from unrelated deletion markers on upgrade.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS removed_summary_turns (summary_id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID',
  );
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS remember_removed_summary_turn
    AFTER DELETE ON conversation_artifacts WHEN json_valid(OLD.result_json) BEGIN
    INSERT INTO removed_summary_turns(summary_id)
    SELECT r.id FROM symptom_summary_runs r
    WHERE r.id=json_extract(OLD.result_json,'$.healthSummary.summaryId')
      AND NOT EXISTS(SELECT 1 FROM removed_summary_turns d WHERE d.summary_id=r.id);
    END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS forget_removed_summary_turn
    AFTER DELETE ON symptom_summary_runs BEGIN
    DELETE FROM removed_summary_turns WHERE summary_id=OLD.id; END`);
  // Conversation deletion guards can run before summary storage is first opened.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS symptom_summary_sources (summary_id TEXT NOT NULL REFERENCES symptom_summary_runs(id) ON DELETE CASCADE, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY(summary_id, record_kind, record_id))',
  );
  await setupSavedGeneratedReportReferences(tx);
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_invalid_summaries (id TEXT PRIMARY KEY NOT NULL)',
  );
  await setupSavedReportSourceEdits(tx);
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_summary_removed AFTER DELETE ON symptom_summary_runs BEGIN
    INSERT INTO conversation_invalid_summaries (id) SELECT OLD.id WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries WHERE id = OLD.id);
    ${retainBuiltResults('generated_summary')} END`,
  );
  // A deleted answer no longer takes the later ones along, so name them all.
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_summary_changed AFTER UPDATE ON symptom_summary_runs WHEN OLD.result_json IS NOT NEW.result_json OR OLD.id IS NOT NEW.id BEGIN
    DELETE FROM conversation_artifacts WHERE id IN (${generatedConversationDescendants('generated_summary')}); END`,
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_artifact_periods (artifact_id TEXT NOT NULL, topic TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL, PRIMARY KEY (artifact_id, topic, from_key, to_key))',
  );
  await ensureConversationPeriodCutoff(tx);
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS agent_memory_records (id TEXT PRIMARY KEY NOT NULL, record_json TEXT NOT NULL)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS agent_memory_removed_sources (source_id TEXT PRIMARY KEY NOT NULL)',
  );
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN
    INSERT OR IGNORE INTO conversation_artifact_removed_sessions (id) VALUES (OLD.id);
    DELETE FROM conversation_artifacts WHERE session_id = OLD.id; END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_artifact_removed AFTER DELETE ON conversation_artifacts BEGIN
    DELETE FROM conversation_artifact_sources WHERE artifact_id = OLD.id;
    DELETE FROM conversation_artifact_periods WHERE artifact_id = OLD.id; END`);
  await setupConversationSourceWithdrawals(tx);
  await setupMarkedSummaryAnswers(tx);
  await setupConversationRecordGuards(tx);
  const indexedPeriods = await indexedMarkerPeriodTables(tx);
  const edges = 'conversation_artifact_sources';
  for (const table of [
    'source_deletion_tombstones',
    'agent_memory_removed_sources',
  ]) {
    const guards = healthPeriodDeletionGuards();
    const kinds: Record<string, string> = {
      health_observations: 'health_observation',
      medication_definitions: 'medication_definition',
      medication_assertions: 'medication_assertion',
      dose_events: 'dose_event',
      symptom_entries: 'symptom_entry',
    };
    const matches = (name: string, contributor: string) =>
      markerPeriodContributorMatches(
        name,
        'NEW.source_id',
        table,
        kinds[name],
        contributor,
        indexedPeriods.has(name),
      );
    const affectedRows = Object.keys(guards)
      .map(name => matches(name, '1'))
      .join(' OR ');
    const committed = table === 'source_deletion_tombstones';
    const cited = (recordKinds: string) =>
      `${edges}.record_id = NEW.source_id AND ${edges}.record_kind ${recordKinds} AND ${markerMatchesArtifactSource(table, 'NEW.source_id', edges, 'identity')}`;
    const records = cited(
      "NOT IN ('generated_summary', 'generated_conversation', 'generated_research')",
    );
    // A staged marker precedes the deletion, which can still fail, so only
    // the committed one closes the saved reports that cite the record.
    const recordRemoval = committed
      ? retainCitingReports(records, edges)
      : removeUncommittedAnswers(
          `SELECT artifact_id FROM ${edges} WHERE ${records}`,
        );
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER conversation_logical_removal_${table} AFTER INSERT ON ${table} BEGIN
      ${recordRemoval}
      UPDATE health_context_generation SET mutations = mutations + 1, deletions = deletions + 1 WHERE singleton = 1 AND (${affectedRows}); END`,
    );
  }
  await setupConversationPeriodGuards(tx);
  await replaceTriggerDefinition(
    tx,
    // An answer handles its own marker. A removed voice call has no row, and
    // the answers that were given its text stay like those of a deleted turn.
    `CREATE TRIGGER conversation_generated_parent_invalidated AFTER INSERT ON conversation_invalid_parents
    WHEN NOT EXISTS (SELECT 1 FROM conversation_artifacts parent WHERE parent.id = NEW.id)
      AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts gone WHERE gone.id = NEW.id) BEGIN
    ${retainBuiltResults('generated_conversation', 'NEW.id')} END`,
  );
  // Any other marker of a saved answer means that it was rewritten.
  const open = (kind: 'generated_summary' | 'generated_conversation') =>
    `SELECT id FROM (${(kind === 'generated_summary' ? generatedSummaryDescendants : generatedConversationDescendants)('generated_conversation', 'NEW.id')}) built
      WHERE NOT ${reportSourceEdited(kind, 'built.id', true)}`;
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_generated_parent_rewritten AFTER INSERT ON conversation_invalid_parents
    WHEN EXISTS (SELECT 1 FROM conversation_artifacts parent WHERE parent.id = NEW.id) BEGIN
    ${removeSummaries(open('generated_summary'))}
    DELETE FROM conversation_artifacts WHERE id IN (${open('generated_conversation')}); END`,
  );
  // The parent triggers above now close or remove the summaries as well.
  await retireTriggerDefinitions(tx, [
    'conversation_generated_summary_removed',
    'conversation_generated_summary_changed',
  ]);
  await setupVisitQuestionGeneratedSourceGuards(tx);
  await setupConversationToolGuards(tx);
  await setupResearchArtifactGuards(tx);
  await setupResearchInputGuards(tx);
  await setupConversationPreviewSchema(tx);
  await setupReportDocumentNotices(tx);
  // Derived prompt checkpoints depend on the owner, request, and withdrawal tables above.
  await setupConversationPromptCheckpoints(tx);
  await setupConversationDerivedIndexes(tx);
}
