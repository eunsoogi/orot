import type { SqlExecutor } from '@orot/storage';
import { replaceTriggerDefinition } from './triggerDefinition';
import { ensureTypedDeletionMarkers } from './typedDeletionMarkers';

/** A reviewed memory goes in two ways. The person deletes it, or the record it
 * was made from is deleted and takes it along. Only the second is part of
 * deleting a record, so only then do the saved reports that cite the memory
 * stay on display. The deleted row cannot say which one it was, and the audit
 * at a later opening sees only that it is missing, so the second way leaves
 * this content-free mark before the row goes. */
const markerTable = 'memory_removed_with_source';

/** SQL condition: the memory `id` (an SQL expression) went with its record. */
export const memoryRemovedWithSource = (id: string) =>
  `EXISTS (SELECT 1 FROM typed_deletion_markers gone WHERE gone.marker_table = '${markerTable}' AND gone.source_id = ${id})`;

// An enclosing UPSERT overrides OR IGNORE, so existing marks are skipped by hand.
const remember = (select: string) =>
  `INSERT INTO typed_deletion_markers (marker_table, source_id, kind)
      SELECT '${markerTable}', leaving.id, 'reviewed_memory' FROM (${select}) leaving WHERE NOT ${memoryRemovedWithSource('leaving.id')}`;

/** Call in the transaction that deletes the memory, before its row goes. */
export const markMemoryRemovedWithSource = (tx: SqlExecutor, id: string) =>
  tx.execute(remember('SELECT ? AS id'), [id]);

/** Install with the guards that read the mark. */
export async function setupMemoryRemovedWithSource(tx: SqlExecutor) {
  await ensureTypedDeletionMarkers(tx);
  // Typed health history removes its memories in its own AFTER DELETE trigger,
  // which an older installation may already have, so the mark is made before.
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER memory_marked_with_manual_history BEFORE DELETE ON manual_history_entries BEGIN
    ${remember(`SELECT m.id FROM agent_memory_records m WHERE EXISTS (
      SELECT 1 FROM json_each(m.record_json, '$.meta.provenance.sourceReferences') s
      WHERE json_extract(s.value, '$.kind') = 'manual_history' AND json_extract(s.value, '$.id') = OLD.id)`)}; END`,
  );
  // The mark belongs to one removal: a memory saved again starts without it.
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER memory_mark_retired AFTER INSERT ON agent_memory_records BEGIN
    DELETE FROM typed_deletion_markers WHERE marker_table = '${markerTable}' AND source_id = NEW.id; END`,
  );
}
