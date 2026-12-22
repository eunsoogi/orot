import type { SqlExecutor } from '@orot/storage';
import {
  markEditedSummaries,
  retainBuiltResults,
  savedAnswer,
} from './conversationSourceWithdrawals';
import {
  generatedConversationDescendants,
  generatedSummaryDescendants,
} from './generatedArtifactDescendants';
import {
  recordReportSourceEdits,
  reportSourceEdited,
} from './savedReportSourceEdits';
import {
  replaceTriggerDefinition,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { completeSummaries } from './summaryDeletionPolicy';
import { removeSummaries } from './rewrittenResultRemoval';

// Keep edges until the recursive query has selected every descendant, even when recursive triggers are disabled.
export const conversationArtifactDescendants = `WITH RECURSIVE descendants(id) AS (
    SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind = 'generated_conversation' AND record_id = OLD.id
    UNION SELECT s.artifact_id FROM conversation_artifact_sources s JOIN descendants d ON s.record_kind = 'generated_conversation' AND s.record_id = d.id
  ) SELECT id FROM descendants`;

/** SQL condition: this update only took Visit Questions out of an answer,
 * because the person deleted them (see deletePreparedVisitQuestions). */
export const visitQuestionsTakenOut = `coalesce(OLD.id IS NEW.id AND OLD.session_id IS NEW.session_id AND OLD.created_at IS NEW.created_at
      AND CASE WHEN json_valid(OLD.result_json) AND json_valid(NEW.result_json) THEN
        json_remove(OLD.result_json, '$.visitQuestions.candidates') IS json_remove(NEW.result_json, '$.visitQuestions.candidates')
        AND NOT EXISTS (SELECT value FROM json_each(NEW.result_json, '$.visitQuestions.candidates')
          EXCEPT SELECT value FROM json_each(OLD.result_json, '$.visitQuestions.candidates')) END, 0)`;

const answers = generatedConversationDescendants('generated_conversation');
const summaries = generatedSummaryDescendants('generated_conversation');
const onlyTakenOut = (select: string) =>
  `SELECT id FROM (${select}) WHERE ${visitQuestionsTakenOut}`;
const markDeleted = (select: string) =>
  `INSERT INTO conversation_deleted_artifacts (id) SELECT DISTINCT d.id FROM (${select}) d WHERE NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id = d.id);`;
const markInvalid =
  'INSERT INTO conversation_invalid_parents (id) SELECT OLD.id WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_parents WHERE id = OLD.id);';
const dropEdges = `DELETE FROM conversation_artifact_sources WHERE NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = artifact_id);
      DELETE FROM conversation_artifact_periods WHERE NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = artifact_id);`;

/** Both storage installation and read-only ownership proof share the exact SQL.
 * A deleted answer leaves the saved results built on it on display, and so do
 * deleted Visit Questions. A rewritten answer takes them along, and its marker
 * comes last because its triggers remove edges of the chain. */
export const conversationParentMutationTriggers = [
  // The deletion mark goes first: the parent marker below then knows that this
  // trigger already closed everything built on the answer.
  `CREATE TRIGGER IF NOT EXISTS conversation_parent_delete AFTER DELETE ON conversation_artifacts BEGIN
      ${markDeleted('SELECT OLD.id AS id')}
      ${markInvalid}
      ${markDeleted(`SELECT id FROM (${answers}) built WHERE NOT ${savedAnswer('built.id')}`)}
      ${retainBuiltResults('generated_conversation')}
      ${dropEdges} END`,
  `CREATE TRIGGER IF NOT EXISTS conversation_parent_update AFTER UPDATE ON conversation_artifacts
    WHEN OLD.id IS NOT NEW.id OR OLD.session_id IS NOT NEW.session_id OR OLD.created_at IS NOT NEW.created_at OR OLD.result_json IS NOT NEW.result_json BEGIN
      ${markEditedSummaries(onlyTakenOut(completeSummaries(summaries)))}
      ${recordReportSourceEdits('generated_conversation', onlyTakenOut(answers))}
      ${markDeleted(`SELECT id FROM (${answers}) built WHERE NOT (${savedAnswer('built.id')} AND ${visitQuestionsTakenOut})`)}
      ${removeSummaries(`SELECT id FROM (${summaries}) WHERE NOT ${visitQuestionsTakenOut}`)}
      DELETE FROM conversation_artifacts WHERE id IN (SELECT id FROM conversation_deleted_artifacts);
      ${markInvalid}
      ${dropEdges} END`,
];

/** What the marker of a conversation parent does to the results built on it. */
export async function setupMarkedConversationParents(tx: SqlExecutor) {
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
}
