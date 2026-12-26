import type { SqlExecutor } from '@orot/storage';
import {
  exactMemoryMarker,
  withdrawnMemoryMarker,
} from './agentMemoryDeletionMarkers';
import {
  replaceTriggerDefinition,
  retireTriggerDefinitions,
} from './triggerDefinition';
import {
  createSavedMemoryChanges,
  savedMemoryChanges,
} from './savedMemorySources';
import { ensureTypedDeletionMarkers } from './typedDeletionMarkers';

/** SQL condition: the reviewed memory `id` (an SQL expression) is gone for the
 * results that cite it. A memory whose origin cannot be proven keeps its row
 * behind a deletion mark, and one whose source was removed keeps it on display. */
export const reviewedMemoryGone = (id: string) =>
  `(NOT EXISTS (SELECT 1 FROM agent_memory_records kept WHERE kept.id = ${id})
      OR EXISTS (SELECT 1 FROM typed_deletion_markers WHERE (${exactMemoryMarker} OR ${withdrawnMemoryMarker}) AND source_id = ${id}))`;

const unremoved = "'kept_with_marked_memory', '', 'reviewed_memory'";

const upgrade = "'closing_earlier_results', '', 'upgrade'";
const flags = `(VALUES (${unremoved}), (${upgrade}))`;

/** SQL condition: startup or a memory mark keeps the row, so this
 * closes the results that cite it and removes nothing, not even an answer
 * without a completion, which an earlier version may have saved. */
export const onlyMarkingMemory = `EXISTS (SELECT 1 FROM typed_deletion_markers
      WHERE (marker_table, source_id, kind) IN ${flags})`;

/** SQL condition: startup closes results of an earlier build. That deletes
 * nothing, so the steps of a tool that read them stay stored as well. Their
 * readers check the sources again and leave them out. */
export const onlyClosingEarlierResults = `EXISTS (SELECT 1 FROM typed_deletion_markers
      WHERE (marker_table, source_id, kind) = (${upgrade}))`;

/** Run statements that close earlier results, letting triggers remove nothing.
 * Closing results writes only receipts and invalid-summary marks, not
 * saved_memory_changes, so keepingRow does not normally run here. Still,
 * startup uses its own flag so a pre-existing or nested keepingRow marker
 * neither collides with UNIQUE nor clears startup's protection early. */
export async function closeEarlierResults(
  tx: SqlExecutor,
  statements: readonly string[],
) {
  if (statements.length) {
    await tx.execute(
      `DELETE FROM typed_deletion_markers WHERE (marker_table, source_id, kind) = (${unremoved})`,
    );
    await tx.execute(
      `INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES (${upgrade})
       ON CONFLICT (marker_table, source_id, kind) DO NOTHING`,
    );
  }
  for (const statement of statements) await tx.execute(statement);
  await tx.execute(
    `DELETE FROM typed_deletion_markers WHERE (marker_table, source_id, kind) IN ${flags}`,
  );
}

/** Run `closing` when a reviewed memory goes: by its row, by its mark or as soon
 * as one of its sources is edited, deleted or closed. The saved results that cite it stay, as after the
 * deletion of any cited record.
 * `closing` receives the SQL expression of the memory ID. */
export async function onReviewedMemoryDeletion(
  tx: SqlExecutor,
  name: string,
  closing: (id: string) => string,
) {
  await ensureTypedDeletionMarkers(tx);
  await createSavedMemoryChanges(tx);
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER ${name} AFTER DELETE ON agent_memory_records BEGIN
    ${closing('OLD.id')} END`,
  );
  const keepingRow = (id: string) => `BEGIN
    INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES (${unremoved});
    ${closing(id)}
    DELETE FROM typed_deletion_markers WHERE (marker_table, source_id, kind) = (${unremoved}); END`;
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER ${name}_marked AFTER INSERT ON typed_deletion_markers
    WHEN NEW.marker_table IN ('saved_agent_memory', 'withdrawn_agent_memory') AND NEW.kind = 'reviewed_memory' ${keepingRow('NEW.source_id')}`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER ${name}_closed AFTER INSERT ON ${savedMemoryChanges} ${keepingRow('NEW.memory_id')}`,
  );
  // An earlier build kept those results only when the memory went with its
  // record, and marked each such memory to tell the two deletions apart.
  await retireTriggerDefinitions(tx, [
    'memory_marked_with_manual_history',
    'memory_mark_retired',
  ]);
}
