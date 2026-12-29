import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import {
  exactMemoryMarker,
  withdrawnMemoryMarker,
} from './agentMemoryDeletionMarkers';
import { setupMemoryParentQuarantine } from './agentMemoryParentQuarantine';
import { setupPeriodRecordMarks } from './periodRecordMarks';
import {
  hasPeriodRecordMarks,
  usedPeriodRecordDeleted,
} from './periodRecordOwners';
import {
  conversationPhotos,
  markSavedMemories,
  savedMemoryChangeTriggers,
  savedMemoryFence,
} from './savedMemoryChanges';
import {
  createSavedMemorySourceTables,
  namedByMemory,
  saveLinksOfStoredMemories,
  savedMemoryLinksReady,
  savedMemoryLinkTriggers,
  savedMemorySources,
} from './savedMemorySources';
import { tableNames } from './resultsClosedToMemory';
import { recordMemoriesOverClosedSources } from './savedMemorySourceState';
import { questionSourcesOutOfUse } from './sourcesOutOfUse';
import { replaceTriggerDefinitions } from './triggerDefinition';

/** Withdraw the memories whose source is already out of use at the upgrade. Only
 * a deleted or replaced source leaves a trace, an earlier edit does not. Nothing
 * is deleted or brought back. */
async function markSourcesAlreadyGone(tx: SqlExecutor) {
  const present = await tableNames(tx);
  const kinds = [
    ...[...Object.keys(STORAGE_TABLES), 'manual_history', 'meal_record'],
    ...(present.has(conversationPhotos) ? ['conversation_photo'] : []),
    ...(present.has('conversation_artifacts')
      ? ['conversation_user_statement']
      : []),
  ]
    .map(kind => `'${kind}'`)
    .join();
  // A photo of another ID is one that the Conversation did not keep as a reply.
  const { rows: records } = await tx.execute(
    `SELECT DISTINCT s.record_id AS id FROM ${savedMemorySources} s WHERE s.record_kind IN (${kinds})
      AND (s.record_kind <> 'conversation_photo' OR s.record_id GLOB 'photo-reply:*#*')`,
  );
  const { rows: questions } = await tx.execute(
    `SELECT q.payload_json FROM visit_questions q WHERE EXISTS (
      SELECT 1 FROM ${savedMemorySources} s WHERE s.record_kind = 'visit_question' AND s.record_id = q.id)`,
  );
  const gone = await questionSourcesOutOfUse(
    tx,
    questions.map(row => ({
      ...{ evidenceSpanIds: [], provenance: { sourceRecordIds: [] } },
      ...JSON.parse(String(row.payload_json)),
    })),
    records.map(row => String(row.id)),
  );
  await tx.execute(
    markSavedMemories(
      `s.record_kind IN (${kinds}, '') AND s.record_id IN (SELECT value FROM json_each(?))`,
    ),
    [JSON.stringify(gone)],
  );
  // What the memory names itself is refused by its ID alone, as at each read.
  if (present.has('agent_memory_removed_sources'))
    await tx.execute(
      markSavedMemories(
        `s.record_kind <> 'reviewed_memory' AND s.record_id IN (SELECT source_id FROM agent_memory_removed_sources)
          AND ${namedByMemory('s.record_id')}`,
      ),
    );
  if (present.has('legacy_symptom_deleted'))
    await tx.execute(
      markSavedMemories(
        "s.record_kind IN ('symptom_entry', '') AND s.record_id IN (SELECT id FROM legacy_symptom_deleted)",
      ),
    );
  // The person deleted the cited memory, or that memory had lost its source.
  if (present.has('typed_deletion_markers'))
    await tx.execute(
      markSavedMemories(
        `s.record_kind = 'reviewed_memory' AND s.record_id IN (SELECT source_id FROM typed_deletion_markers
          WHERE (${exactMemoryMarker}) OR (${withdrawnMemoryMarker}))`,
      ),
    );
}

const installed = async (tx: SqlExecutor, trigger: string) =>
  (
    await tx.execute(
      "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?",
      [trigger],
    )
  ).rows.length > 0;

/** Follow every source of the saved memories, so that a memory leaves AI use
 * when one of them is edited, deleted or closed. All of it is installed in one
 * transaction, once the triggers of the saved results are the current ones, so
 * that a start that fails leaves nothing. A database that already has it is only
 * read. */
export async function completeSavedMemorySources(tx: SqlExecutor) {
  const records = await tableNames(tx);
  // Every record table comes from the same migrations.
  if (!records.has('visit_questions') || !records.has('manual_history_entries'))
    return;
  await setupMemoryParentQuarantine(tx);
  await createSavedMemorySourceTables(tx);
  const upgraded = await installed(tx, savedMemoryLinksReady);
  if (!upgraded) await saveLinksOfStoredMemories(tx);
  // After the fill: the periods of earlier memories have no known save time.
  const deletionsFollowed = await installed(
    tx,
    'period_record_source_marked_reviewed_memory',
  );
  await setupPeriodRecordMarks(tx, 'reviewed_memory');
  await replaceTriggerDefinitions(tx, [
    ...savedMemoryChangeTriggers(await tableNames(tx)),
    savedMemoryFence,
  ]);
  // The marks of deletions that had stopped before came ahead of the triggers.
  if (!deletionsFollowed && (await hasPeriodRecordMarks(tx)))
    await tx.execute(
      markSavedMemories(
        usedPeriodRecordDeleted('reviewed_memory', 's.memory_id'),
      ),
    );
  if (!upgraded) {
    // After the fence, which carries each mark on to what cites the memory.
    await markSourcesAlreadyGone(tx);
    await recordMemoriesOverClosedSources(tx);
  }
  // Last, because their presence says that all of the above was done.
  await replaceTriggerDefinitions(tx, savedMemoryLinkTriggers);
}
