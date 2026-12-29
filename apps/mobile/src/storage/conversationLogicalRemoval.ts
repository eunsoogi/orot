import type { SqlExecutor } from '@orot/storage';
import { healthPeriodDeletionGuards } from './healthPeriodDependencies';
import {
  indexedMarkerPeriodTables,
  markerPeriodContributorMatches,
} from './markerPeriodContributors';
import { markerMatchesArtifactSource } from './typedDeletionMarkers';
import {
  removeUncommittedAnswers,
  retainCitingReports,
} from './conversationSourceWithdrawals';

/** Exact canonical logical-removal trigger and its counter condition. */
export async function conversationLogicalRemovalEvents(tx: SqlExecutor) {
  const indexedPeriods = await indexedMarkerPeriodTables(tx);
  const definitions: {
    table: string;
    event: 'INSERT';
    guard: string;
    deletions: 1;
    sql: string;
  }[] = [];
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
    definitions.push({
      table,
      event: 'INSERT',
      guard: affectedRows,
      deletions: 1,
      sql: `CREATE TRIGGER conversation_logical_removal_${table} AFTER INSERT ON ${table} BEGIN
      ${recordRemoval}
      UPDATE health_context_generation SET mutations = mutations + 1, deletions = deletions + 1 WHERE singleton = 1 AND (${affectedRows}); END`,
    });
  }
  return definitions;
}
