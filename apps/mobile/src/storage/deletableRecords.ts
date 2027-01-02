import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { exactMemoryMarker } from './agentMemoryDeletionMarkers';
import { recordMarkedDeleted } from './typedDeletionMarkers';
import { voiceCallPartSql } from './voiceCallLineage';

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
  conversation_artifacts: ['generated_conversation'],
  conversation_direct_photo_replies: ['visit_conversation_photo'],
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

/** An edited source also marks the memory that rests on it, and the deletion of
 * a symptom is fenced before its row goes. */
const markedGone = (present: ReadonlySet<string>, kind: string) => {
  if (kind === 'reviewed_memory')
    return `EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = read.id)`;
  const marked = recordMarkedDeleted('read.id', `'${kind}'`);
  return kind === 'symptom_entry' && present.has('legacy_symptom_deleted')
    ? `${marked} OR EXISTS (SELECT 1 FROM legacy_symptom_deleted fenced WHERE fenced.id = read.id)`
    : marked;
};
/** A voice call or a photo reply in the dialogue is no saved answer. */
const elsewhere = (present: ReadonlySet<string>, table: string) =>
  table !== 'conversation_artifacts'
    ? ''
    : ` AND NOT ${voiceCallPartSql('read.id')}${
        present.has('conversation_direct_photo_replies')
          ? ' AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_replies photo WHERE photo.id = read.id)'
          : ''
      }`;

/** SQL condition: the record `read.id` of the kind `read.kind` was deleted. It
 * is null for a kind that has no table here. */
export const recordGone = (present: ReadonlySet<string>) =>
  `CASE read.kind ${Object.entries({ ...recordTables, ...resultTables })
    .filter(([table]) => present.has(table))
    .flatMap(([table, kinds]) =>
      kinds.map(
        kind => `WHEN '${kind}' THEN
        (NOT EXISTS (SELECT 1 FROM ${table} kept WHERE ${storedId(table, 'kept')} = read.id)${elsewhere(present, table)}) OR ${markedGone(present, kind)}`,
      ),
    )
    .join(' ')} END`;
