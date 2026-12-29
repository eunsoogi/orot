import {
  healthPeriodTriggerNames,
  replaceTriggerDefinition,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import {
  jsonValueChangedPredicate,
  memoryContentChangedPredicate,
} from './memoryContentChange';
import { transcriptCorrection } from './citedSourceChanges';
import { removeUncommittedAnswers } from './conversationSourceWithdrawals';
import { onReviewedMemoryDeletion } from './reviewedMemoryDeletion';
import { visitQuestionsTakenOut } from './visitQuestionsTakenOut';
import {
  ensureSavedReportSourceEdits,
  recordReportSourceEdits,
  reportSourceEdited,
} from './savedReportSourceEdits';
import {
  ensureTypedDeletionMarkers,
  markerMatchesArtifactSource,
} from './typedDeletionMarkers';

const citing = (where: string, id = 'artifact_id') =>
  `SELECT ${id} FROM research_artifact_sources WHERE ${where}`;
const remove = (where: string) =>
  `DELETE FROM research_artifacts WHERE id IN (${citing(where)});`;
/** Keep the results for display only. The receipt closes them, and everything
 * built on them, to new use (see setupResearchArtifactGuards). */
const retain = (where: string) =>
  recordReportSourceEdits(
    'generated_research',
    citing(where, "'research-' || artifact_id AS id"),
  );

/** A staged marker precedes the deletion, which can still fail. It leaves the
 * saved results alone and only stops the running work that already read them. */
const stopRunningUse = (where: string, present: ReadonlySet<unknown>) => {
  const read = `record_kind = 'generated_research' AND record_id IN (${citing(where, "'research-' || artifact_id")})`;
  return [
    present.has('conversation_tool_events') &&
      present.has('conversation_tool_dependencies') &&
      `DELETE FROM conversation_tool_events WHERE (session_id, run_id, call_id) IN (
        SELECT session_id, run_id, call_id FROM conversation_tool_dependencies WHERE ${read});`,
    present.has('conversation_artifacts') &&
      present.has('conversation_completions') &&
      present.has('conversation_artifact_sources') &&
      removeUncommittedAnswers(
        `SELECT artifact_id FROM conversation_artifact_sources WHERE ${read}`,
      ),
  ]
    .filter(Boolean)
    .join('\n      ');
};

/** Keep saved research, like every other saved result, when a record or memory
 * it cites is edited or deleted, by the person or by Apple Health sync, or when
 * an AI result it was built on is deleted. Remove it when that AI result is
 * rewritten. */
export async function setupResearchInputGuards(tx: SqlExecutor) {
  await ensureTypedDeletionMarkers(tx);
  await ensureSavedReportSourceEdits(tx);
  const result = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  const present = new Set(result.rows.map(row => row.name));
  if (
    !present.has('research_artifacts') ||
    !present.has('research_artifact_sources') ||
    !present.has('research_artifact_periods')
  )
    return;
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS research_artifact_periods_scope ON research_artifact_periods (topic, from_key, to_key)',
  );
  if (present.has('agent_memory_records'))
    await onReviewedMemoryDeletion(
      tx,
      'research_input_reviewed_memory_delete',
      id => retain(`record_kind = 'reviewed_memory' AND record_id = ${id}`),
    );
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS research_inputs_removed AFTER DELETE ON research_artifacts BEGIN
    DELETE FROM research_artifact_sources WHERE artifact_id = OLD.id;
    DELETE FROM research_artifact_periods WHERE artifact_id = OLD.id; END`);
  const sources: Array<[string, string, string]> = [
    ...Object.entries(STORAGE_TABLES).map(
      ([kind, value]) =>
        [kind, value.table, 'payload_json'] as [string, string, string],
    ),
    ['manual_history', 'manual_history_entries', 'payload_json'],
    ['meal_record', 'meal_entries', 'effective_at'],
    ['reviewed_memory', 'agent_memory_records', 'record_json'],
    ['generated_summary', 'symptom_summary_runs', 'result_json'],
    ['generated_conversation', 'conversation_artifacts', 'result_json'],
  ];
  for (const [kind, table, column] of sources) {
    if (!present.has(table)) continue;
    for (const event of ['DELETE', 'UPDATE'] as const) {
      if (kind === 'reviewed_memory' && event === 'DELETE') continue;
      const name = `research_input_${kind}_${event.toLowerCase()}`;
      const changed =
        table === 'agent_memory_records'
          ? memoryContentChangedPredicate()
          : table === 'symptom_summary_runs'
            ? 'OLD.created_at IS NOT NEW.created_at OR OLD.model_name IS NOT NEW.model_name OR OLD.result_json IS NOT NEW.result_json'
            : table === 'conversation_artifacts'
              ? 'OLD.session_id IS NOT NEW.session_id OR OLD.created_at IS NOT NEW.created_at OR OLD.result_json IS NOT NEW.result_json'
              : table === 'meal_entries'
                ? 'OLD.effective_at IS NOT NEW.effective_at'
                : jsonValueChangedPredicate(`OLD.${column}`, `NEW.${column}`);
      const cited = `record_kind = '${kind}' AND record_id = OLD.id`;
      const when =
        event === 'UPDATE' ? `WHEN OLD.id IS NOT NEW.id OR ${changed}` : '';
      await replaceTriggerDefinition(
        tx,
        `CREATE TRIGGER ${name} AFTER ${event} ON ${table} ${when} BEGIN
        ${
          event === 'DELETE' || !kind.startsWith('generated_')
            ? retain(cited)
            : kind === 'generated_summary'
              ? remove(cited)
              : `${remove(`${cited} AND NOT ${visitQuestionsTakenOut}`)}
        ${retain(`${cited} AND ${visitQuestionsTakenOut}`)}`
        } END`,
      );
    }
  }
  if (present.has('manual_history_entries'))
    // A correction adds a successor and keeps the cited original row.
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER research_input_manual_corrected AFTER INSERT ON manual_history_entries WHEN NEW.supersedes_id IS NOT NULL BEGIN
      ${retain("record_kind = 'manual_history' AND record_id = NEW.supersedes_id")} END`,
    );
  const corrected = transcriptCorrection();
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER research_input_transcript_corrected AFTER ${corrected.event} WHEN ${corrected.when} BEGIN
      ${retain(corrected.cited)} END`,
  );
  for (const table of [
    'source_deletion_tombstones',
    'agent_memory_removed_sources',
  ]) {
    if (!present.has(table)) continue;
    const cited = `record_id = NEW.source_id AND record_kind NOT IN ('generated_summary', 'generated_conversation', 'generated_research') AND ${markerMatchesArtifactSource(table, 'NEW.source_id', 'research_artifact_sources', 'source_identity')}`;
    const name = `research_${table}_removed`;
    const closing =
      table === 'source_deletion_tombstones'
        ? retain(cited)
        : stopRunningUse(cited, present);
    // Without a conversation store no running work can have read the results.
    if (closing)
      await replaceTriggerDefinition(
        tx,
        `CREATE TRIGGER ${name} AFTER INSERT ON ${table} BEGIN
      ${closing} END`,
      );
    else await retireTriggerDefinitions(tx, [name]);
  }
  // A marker with a receipt only closes the summary, and the deletion of a
  // parent keeps the research (see above). Any other marker still removes it.
  if (present.has('conversation_invalid_summaries'))
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER research_conversation_invalid_summaries_invalidated AFTER INSERT ON conversation_invalid_summaries
      WHEN NOT ${reportSourceEdited('generated_summary', 'NEW.id')}
        AND EXISTS (SELECT 1 FROM symptom_summary_runs parent WHERE parent.id = NEW.id) BEGIN
      ${remove("record_kind = 'generated_summary' AND record_id = NEW.id")} END`,
    );
  // The triggers on the answer itself cover its deletion and its rewriting.
  await retireTriggerDefinitions(tx, [
    'research_conversation_invalid_parents_invalidated',
  ]);
  // A saved research result stays as saved when a health row that only falls
  // inside its period is added, edited, moved, deleted, corrected or
  // logically removed. Directly cited sources keep the triggers above.
  await retireTriggerDefinitions(tx, [
    ...healthPeriodTriggerNames('research_period_', [
      '_insert',
      '_update',
      '_delete',
    ]),
    ...healthPeriodTriggerNames('research_period_stale_', [
      '_insert',
      '_update',
    ]),
  ]);
  if (present.has('transcript_artifact_staleness')) {
    for (const event of ['INSERT', 'UPDATE'] as const) {
      await replaceTriggerDefinition(
        tx,
        `CREATE TRIGGER research_input_stale_${event.toLowerCase()} AFTER ${event} ON transcript_artifact_staleness BEGIN
        ${retain('record_kind = NEW.artifact_kind AND record_id = NEW.artifact_id')} END`,
      );
    }
  }
}
