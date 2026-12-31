import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { recordMarkedDeleted } from './typedDeletionMarkers';

/** The records that a person can delete, by table, and the names that a saved
 * source uses for them. */
export const recordTables: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(
    Object.entries(STORAGE_TABLES).map(([kind, { table }]) => [table, [kind]]),
  ),
  manual_history_entries: ['manual_history'],
  meal_entries: ['meal_record', 'visit_meal_record'],
};
/** Saved results and memories. Those that an answer in progress read are known,
 * or their own deletion handles the rest (eraseRetiredMemoryRecovery). */
export const resultTables: typeof recordTables = {
  agent_memory_records: ['reviewed_memory'],
  symptom_summary_runs: ['generated_summary'],
  conversation_artifacts: [
    'generated_conversation',
    'visit_conversation_photo',
  ],
  research_artifacts: ['generated_research'],
};
export const storedId = (table: string, row: string) =>
  table === 'research_artifacts' ? `'research-' || ${row}.id` : `${row}.id`;

export async function tablesIn(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  return new Set(rows.map(row => String(row.name)));
}

/** SQL condition: the record `read.id` of the kind `read.kind` was deleted. It
 * is null for a kind that has no table here. */
export const recordGone = (
  present: ReadonlySet<string>,
  marked = recordMarkedDeleted,
) =>
  `CASE read.kind ${Object.entries({ ...recordTables, ...resultTables })
    .filter(([table]) => present.has(table))
    .flatMap(([table, kinds]) =>
      kinds.map(
        kind => `WHEN '${kind}' THEN
        NOT EXISTS (SELECT 1 FROM ${table} kept WHERE ${storedId(table, 'kept')} = read.id) OR ${marked('read.id', `'${kind}'`)}`,
      ),
    )
    .join(' ')} END`;
