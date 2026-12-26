import { STORAGE_TABLES } from './contracts';
import type { SqlExecutor } from './sql';

/** The marks that the app writes itself. Every check below reads these tables,
 * so the setup of the store makes them before any read. */
export async function createDeletionMarkTables(sql: SqlExecutor) {
  await sql.execute(
    'CREATE TABLE IF NOT EXISTS agent_memory_removed_sources (source_id TEXT PRIMARY KEY NOT NULL)',
  );
  await sql.execute(
    'CREATE TABLE IF NOT EXISTS typed_deletion_markers (marker_table TEXT NOT NULL, source_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (marker_table, source_id, kind))',
  );
}

/** Unknown legacy markers remain global fences; typed markers apply only to their declared kind. */
export function markerMatchesKind(table: string, id: string, kind: string) {
  const rows = `marker_table = '${table}' AND source_id = ${id}`;
  return `(NOT EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${rows}) OR EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${rows} AND (kind = '*' OR kind = ${kind})))`;
}

/** SQL condition: the record `id` of this kind is marked as deleted. The mark
 * comes first and the row goes later, so a row alone does not say it is kept.
 * It is an OR, so put it in parentheses to negate or combine it. */
export const recordMarkedDeleted = (id: string, kind: string) =>
  ['source_deletion_tombstones', 'agent_memory_removed_sources']
    .map(
      (table) =>
        `EXISTS (SELECT 1 FROM ${table} marked WHERE marked.source_id = ${id}
     AND (${kind} IS NULL OR ${markerMatchesKind(table, 'marked.source_id', kind)}))`,
    )
    .join(' OR ');

/** SQL condition: this ID, whose kind is not known, is marked as deleted and no
 * stored record with it is kept. A mark for one kind leaves a record of another
 * kind with the same ID readable. */
export const everyRecordMarkedDeleted = (id: string) =>
  `((${recordMarkedDeleted(id, 'NULL')}) AND NOT (${[
    ...Object.entries(STORAGE_TABLES).map(([kind, { table }]) => [kind, table]),
    ['manual_history', 'manual_history_entries'],
  ]
    .map(
      ([kind, table]) =>
        `EXISTS (SELECT 1 FROM ${table} kept WHERE kept.id = ${id} AND NOT (${recordMarkedDeleted('kept.id', `'${kind}'`)}))`,
    )
    .join(' OR ')}))`;
