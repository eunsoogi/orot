import type { SqlExecutor } from '@orot/storage';
import { exactMemoryMarker } from './agentMemoryDeletionMarkers';
import {
  replaceTriggerDefinition,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { ensureTypedDeletionMarkers } from './typedDeletionMarkers';

/** SQL condition: the reviewed memory `id` (an SQL expression) is gone. A
 * memory whose origin cannot be proven keeps its row behind a deletion mark. */
export const reviewedMemoryGone = (id: string) =>
  `(NOT EXISTS (SELECT 1 FROM agent_memory_records kept WHERE kept.id = ${id})
      OR EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = ${id}))`;

const unremoved = "'kept_with_marked_memory', '', 'reviewed_memory'";

/** SQL condition: a memory is being marked, not deleted. Its row stays, so this
 * closes the results that cite it and removes nothing, not even an answer
 * without a completion, which an earlier version may have saved. */
export const onlyMarkingMemory = `EXISTS (SELECT 1 FROM typed_deletion_markers
      WHERE (marker_table, source_id, kind) = (${unremoved}))`;

/** Run `closing` when a reviewed memory goes, by its row or by its mark. The
 * saved results that cite it stay, as after the deletion of any cited record.
 * `closing` receives the SQL expression of the memory ID. */
export async function onReviewedMemoryDeletion(
  tx: SqlExecutor,
  name: string,
  closing: (id: string) => string,
) {
  await ensureTypedDeletionMarkers(tx);
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER ${name} AFTER DELETE ON agent_memory_records BEGIN
    ${closing('OLD.id')} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER ${name}_marked AFTER INSERT ON typed_deletion_markers
    WHEN NEW.marker_table = 'saved_agent_memory' AND NEW.kind = 'reviewed_memory' BEGIN
    INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES (${unremoved});
    ${closing('NEW.source_id')}
    DELETE FROM typed_deletion_markers WHERE (marker_table, source_id, kind) = (${unremoved}); END`,
  );
  // An earlier build kept those results only when the memory went with its
  // record, and marked each such memory to tell the two deletions apart.
  await retireTriggerDefinitions(tx, [
    'memory_marked_with_manual_history',
    'memory_mark_retired',
  ]);
}
