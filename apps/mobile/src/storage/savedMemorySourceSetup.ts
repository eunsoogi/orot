import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { setupMemoryParentQuarantine } from './agentMemoryParentQuarantine';
import { setupPeriodRecordMarks } from './periodRecordMarks';
import {
  conversationPhotos,
  markSavedMemories,
  photoOf,
  savedMemoryChangeTriggers,
  savedMemoryFence,
} from './savedMemoryChanges';
import {
  createSavedMemorySourceTables,
  saveLinksOfStoredMemories,
  savedMemoryLinksReady,
  savedMemoryLinkTriggers,
  savedMemorySources,
} from './savedMemorySources';
import { recordMemoriesOverClosedSources } from './savedMemorySourceState';
import { listSourcesOutOfUse } from './sourcesOutOfUse';
import { replaceTriggerDefinitions } from './triggerDefinition';

const meals = 'meal_entries';

/** Condition on the links `s`, for the upgrade: this meal or photo was deleted
 * before the triggers watched it, or its conversation was. */
const conversationSourceGone = (present: ReadonlySet<unknown>) =>
  [
    present.has(meals)
      ? `s.record_kind = 'meal_record' AND NOT EXISTS (SELECT 1 FROM ${meals} m WHERE m.id = s.record_id AND m.deleted_at IS NULL)`
      : '0',
    present.has(conversationPhotos) &&
    present.has('conversation_artifact_sessions')
      ? `s.record_id GLOB 'photo-reply:*#*' AND s.record_kind = 'conversation_photo' AND NOT EXISTS (SELECT 1 FROM ${conversationPhotos} r
        JOIN conversation_artifact_sessions c ON c.id = r.session_id AND c.hidden = 0 WHERE ${photoOf('r.id')})`
      : '0',
  ].join(' OR ');

/** Withdraw the memories whose source is already out of use at the upgrade. Only
 * a deleted or replaced source leaves a trace, an earlier edit does not. Nothing
 * is deleted or brought back. Of a question, only the sources without an excerpt
 * are known to be records of this database, as in lacksSourceSpan. */
async function markSourcesAlreadyGone(tx: SqlExecutor) {
  const kinds = [...Object.keys(STORAGE_TABLES), 'manual_history']
    .map(kind => `'${kind}'`)
    .join();
  const questions = `${savedMemorySources} s JOIN visit_questions q ON s.record_kind = 'visit_question' AND s.record_id = q.id`;
  const { rows } = await tx.execute(
    `SELECT s.record_id AS id FROM ${savedMemorySources} s WHERE s.record_kind IN (${kinds})
      UNION SELECT json_extract(q.payload_json, '$.appointmentId') FROM ${questions}
      UNION SELECT source.value FROM ${questions}, json_each(q.payload_json, '$.provenance.sourceRecordIds') source
      WHERE json_extract(q.payload_json, '$.kind') IS NOT 'clarification' AND ${[
        'evidenceSpanIds',
        'healthContextSources',
        'conversationSources',
        'generatedArtifactSources',
      ]
        .map(
          field =>
            `coalesce(json_array_length(q.payload_json, '$.${field}'), 0) = 0`,
        )
        .join(' AND ')}`,
  );
  const gone = await listSourcesOutOfUse(
    tx,
    rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : [])),
  );
  await tx.execute(
    markSavedMemories(
      `s.record_kind IN (${kinds}, '') AND s.record_id IN (SELECT value FROM json_each(?))`,
    ),
    [JSON.stringify(gone)],
  );
  await tx.execute(
    markSavedMemories(conversationSourceGone(await tablesOf(tx))),
  );
}

const tablesOf = async (tx: SqlExecutor) =>
  new Set(
    (
      await tx.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).rows.map(row => row.name),
  );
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
  const records = await tablesOf(tx);
  // Every record table comes from the same migrations.
  if (!records.has('visit_questions') || !records.has('manual_history_entries'))
    return;
  await setupMemoryParentQuarantine(tx);
  await createSavedMemorySourceTables(tx);
  const upgraded = await installed(tx, savedMemoryLinksReady);
  if (!upgraded) await saveLinksOfStoredMemories(tx);
  // After the fill: the periods of earlier memories have no known save time.
  await setupPeriodRecordMarks(tx, 'reviewed_memory');
  await replaceTriggerDefinitions(tx, [
    ...savedMemoryChangeTriggers(await tablesOf(tx)),
    savedMemoryFence,
  ]);
  if (!upgraded) {
    // After the fence, which carries each mark on to what cites the memory.
    await markSourcesAlreadyGone(tx);
    await recordMemoriesOverClosedSources(tx);
  }
  // Last, because their presence says that all of the above was done.
  await replaceTriggerDefinitions(tx, savedMemoryLinkTriggers);
}
