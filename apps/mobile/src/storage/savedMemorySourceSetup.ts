import {
  listAbsentSourceIds,
  STORAGE_TABLES,
  type SqlExecutor,
} from '@orot/storage';
import { setupMemoryParentQuarantine } from './agentMemoryParentQuarantine';
import { setupPeriodRecordMarks } from './periodRecordMarks';
import {
  markSavedMemories,
  savedMemoryChangeTriggers,
  savedMemoryFence,
} from './savedMemoryChanges';
import {
  createSavedMemorySourceTables,
  saveLinksOfStoredMemories,
  savedMemoryLinkTriggers,
  savedMemorySources,
} from './savedMemorySources';
import { replaceTriggerDefinitions } from './triggerDefinition';

/** Withdraw the memories whose source is already gone at the upgrade. Only a
 * deleted source leaves a trace, an earlier edit does not. Nothing is deleted
 * or brought back. Of a question, only the sources without an excerpt are known
 * to be records of this database, as in lacksSourceSpan. */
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
  const absent = await listAbsentSourceIds(
    tx,
    rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : [])),
  );
  await tx.execute(
    markSavedMemories(
      `s.record_kind IN (${kinds}, '') AND s.record_id IN (SELECT value FROM json_each(?))`,
    ),
    [JSON.stringify(absent)],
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
 * when one of them is edited, deleted or closed. Startup runs this before the
 * tables of conversations exist and, through the function below, after that. A
 * database that already has all of it is only read. */
export async function setupSavedMemorySources(tx: SqlExecutor) {
  const records = await tablesOf(tx);
  // Every record table comes from the same migrations.
  if (!records.has('visit_questions') || !records.has('manual_history_entries'))
    return false;
  await setupMemoryParentQuarantine(tx);
  await createSavedMemorySourceTables(tx);
  if (!(await installed(tx, 'saved_memory_links_saved')))
    await saveLinksOfStoredMemories(tx);
  // After the fill: the periods of earlier memories have no known save time.
  await setupPeriodRecordMarks(tx, 'reviewed_memory');
  await replaceTriggerDefinitions(tx, [
    ...savedMemoryChangeTriggers(await tablesOf(tx)),
    ...savedMemoryLinkTriggers,
  ]);
  return true;
}

/** The last step, once the triggers of all saved results are the current ones. */
export async function completeSavedMemorySources(tx: SqlExecutor) {
  if (!(await setupSavedMemorySources(tx))) return;
  if (!(await installed(tx, 'saved_memory_change_fenced')))
    await markSourcesAlreadyGone(tx);
  await replaceTriggerDefinitions(tx, [savedMemoryFence]);
}
