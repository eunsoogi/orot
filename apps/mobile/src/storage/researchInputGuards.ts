import {
  healthPeriodTriggerNames,
  replaceTriggerDefinition,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { memoryContentChangedPredicate } from './memoryContentChange';
import {
  ensureTypedDeletionMarkers,
  markerMatchesArtifactSource,
} from './typedDeletionMarkers';

/** Remove generated research when any input changes; no copied private text survives its source. */
export async function setupResearchInputGuards(tx: SqlExecutor) {
  await ensureTypedDeletionMarkers(tx);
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
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS research_inputs_removed AFTER DELETE ON research_artifacts BEGIN
    DELETE FROM research_artifact_sources WHERE artifact_id = OLD.id;
    DELETE FROM research_artifact_periods WHERE artifact_id = OLD.id; END`);
  const sources: Array<[string, string, string]> = [
    ...Object.entries(STORAGE_TABLES).map(
      ([kind, value]) =>
        [kind, value.table, 'payload_json'] as [string, string, string],
    ),
    ['manual_history', 'manual_history_entries', 'payload_json'],
    ['reviewed_memory', 'agent_memory_records', 'record_json'],
    ['generated_summary', 'symptom_summary_runs', 'result_json'],
    ['generated_conversation', 'conversation_artifacts', 'result_json'],
  ];
  for (const [kind, table, column] of sources) {
    if (!present.has(table)) continue;
    for (const event of ['DELETE', 'UPDATE'] as const) {
      const name = `research_input_${kind}_${event.toLowerCase()}`;
      const changed =
        table === 'agent_memory_records'
          ? memoryContentChangedPredicate()
          : table === 'symptom_summary_runs'
            ? 'OLD.created_at IS NOT NEW.created_at OR OLD.model_name IS NOT NEW.model_name OR OLD.result_json IS NOT NEW.result_json'
            : table === 'conversation_artifacts'
              ? 'OLD.session_id IS NOT NEW.session_id OR OLD.created_at IS NOT NEW.created_at OR OLD.result_json IS NOT NEW.result_json'
              : `OLD.${column} IS NOT NEW.${column}`;
      const when =
        event === 'UPDATE' ? `WHEN OLD.id IS NOT NEW.id OR ${changed}` : '';
      await replaceTriggerDefinition(
        tx,
        `CREATE TRIGGER ${name} AFTER ${event} ON ${table} ${when} BEGIN
        DELETE FROM research_artifacts WHERE id IN (SELECT artifact_id FROM research_artifact_sources WHERE record_kind = '${kind}' AND record_id = OLD.id); END`,
      );
    }
  }
  if (present.has('manual_history_entries'))
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS research_input_manual_corrected AFTER INSERT ON manual_history_entries WHEN NEW.supersedes_id IS NOT NULL BEGIN
      DELETE FROM research_artifacts WHERE id IN (SELECT artifact_id FROM research_artifact_sources WHERE record_kind = 'manual_history' AND record_id = NEW.supersedes_id); END`);
  for (const table of [
    'source_deletion_tombstones',
    'agent_memory_removed_sources',
  ]) {
    if (!present.has(table)) continue;
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER research_${table}_removed AFTER INSERT ON ${table} BEGIN
      DELETE FROM research_artifacts WHERE id IN (SELECT artifact_id FROM research_artifact_sources WHERE record_id = NEW.source_id AND record_kind NOT IN ('generated_summary', 'generated_conversation', 'generated_research') AND ${markerMatchesArtifactSource(table, 'NEW.source_id', 'research_artifact_sources', 'source_identity')}); END`,
    );
  }
  for (const [table, kind] of [
    ['conversation_invalid_summaries', 'generated_summary'],
    ['conversation_invalid_parents', 'generated_conversation'],
  ] as const) {
    if (!present.has(table)) continue;
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS research_${table}_invalidated AFTER INSERT ON ${table} BEGIN
      DELETE FROM research_artifacts WHERE id IN (SELECT artifact_id FROM research_artifact_sources WHERE record_kind = '${kind}' AND record_id = NEW.id); END`);
  }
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
      await tx.execute(`CREATE TRIGGER IF NOT EXISTS research_input_stale_${event.toLowerCase()} AFTER ${event} ON transcript_artifact_staleness BEGIN
        DELETE FROM research_artifacts WHERE id IN (SELECT artifact_id FROM research_artifact_sources WHERE record_kind = NEW.artifact_kind AND record_id = NEW.artifact_id); END`);
    }
  }
}
