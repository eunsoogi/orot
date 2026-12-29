import { replaceTriggerDefinition } from './triggerDefinition';
import { markerMatchesKind, type SqlExecutor } from '@orot/storage';

export {
  everyRecordMarkedDeleted,
  markerMatchesKind,
  recordMarkedDeleted,
} from '@orot/storage';

/** Both tables of marks. */
export const deletionMarks = [
  'source_deletion_tombstones',
  'agent_memory_removed_sources',
] as const;

const normalizedArtifactSourceKind = (column: string) =>
  `CASE ${column} WHEN 'visit_meal_record' THEN 'meal_record' WHEN 'visit_conversation_photo' THEN 'conversation_photo' ELSE ${column} END`;

/** Resolve aliases through records in the same artifact; unknown aliases remain conservative. */
export function markerMatchesArtifactSource(
  table: string,
  id: string,
  sourceTable: string,
  identityKind: string,
) {
  const sameRecord = `s.artifact_id = ${sourceTable}.artifact_id AND s.record_id = ${sourceTable}.record_id AND s.record_kind != '${identityKind}'`;
  const sourceKind = normalizedArtifactSourceKind(`${sourceTable}.record_kind`);
  const siblingKind = normalizedArtifactSourceKind('s.record_kind');
  return `((${sourceTable}.record_kind != '${identityKind}' AND ${markerMatchesKind(table, id, sourceKind)}) OR (${sourceTable}.record_kind = '${identityKind}' AND (NOT EXISTS (SELECT 1 FROM ${sourceTable} s WHERE ${sameRecord}) OR EXISTS (SELECT 1 FROM ${sourceTable} s WHERE ${sameRecord} AND ${markerMatchesKind(table, id, siblingKind)}))))`;
}

export async function ensureTypedDeletionMarkers(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS typed_deletion_markers (marker_table TEXT NOT NULL, source_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (marker_table, source_id, kind))',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS typed_deletion_write_context (marker_table TEXT NOT NULL, source_id TEXT NOT NULL, PRIMARY KEY (marker_table, source_id))',
  );
  const tables = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('source_deletion_tombstones', 'agent_memory_removed_sources')",
  );
  for (const row of tables.rows) {
    const table = row.name;
    if (
      table !== 'source_deletion_tombstones' &&
      table !== 'agent_memory_removed_sources'
    )
      continue;
    // A generic writer cannot silently reuse an earlier typed fence for another kind.
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER ${table}_generic_marker BEFORE INSERT ON ${table} WHEN NOT EXISTS (SELECT 1 FROM typed_deletion_write_context WHERE marker_table = '${table}' AND source_id = NEW.source_id) AND EXISTS (SELECT 1 FROM typed_deletion_markers WHERE marker_table = '${table}' AND source_id = NEW.source_id) BEGIN INSERT OR IGNORE INTO typed_deletion_markers VALUES ('${table}', NEW.source_id, '*'); DELETE FROM ${table} WHERE source_id = NEW.source_id; END`,
    );
  }
}
