import type { SqlExecutor } from '@orot/storage';
import {
  exactAgentMemoryDeletionRevision,
  exactMemoryMarker,
  withdrawnAgentMemoryIds,
  withdrawnMemoryMarker,
} from './agentMemoryDeletionMarkers';
import {
  memoryParentAvailable,
  memoryParentQuarantineSources,
} from './agentMemoryParentQuarantine';
import { decodeAgentMemoryRecord } from './agentMemoryStorageRecords';
import { listNotesWithoutConversation } from './conversationNoteSources';
import { resultsClosedToMemory } from './resultsClosedToMemory';
import { listSavedResultsOnDeletedRecord } from './restsOnDeletedRecord';
import { savedMemoryChanges, savedMemorySources } from './savedMemorySources';

const marked = (marker: string, id: string) =>
  `EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${marker} AND source_id = ${id})`;
const quarantined = (id: string) =>
  `EXISTS (SELECT 1 FROM memory_parent_quarantine held WHERE held.memory_id = ${id})`;

/** SQL condition: a source of this memory was edited, deleted or closed, and the
 * memory is not out of use yet. */
export const savedMemoryClosed = (id: string) =>
  `(EXISTS (SELECT 1 FROM ${savedMemoryChanges} c WHERE c.memory_id = ${id})
    AND NOT ${marked(exactMemoryMarker, id)} AND NOT ${marked(withdrawnMemoryMarker, id)} AND NOT ${quarantined(id)})`;

/** Whether the links of saved memories are stored here. An older database that
 * a read opens before the app's own setup has none. */
export async function hasSavedMemorySources(tx: SqlExecutor) {
  const names = [
    savedMemorySources,
    savedMemoryChanges,
    'typed_deletion_markers',
    'memory_parent_quarantine',
    'agent_memory_records',
  ];
  const { rows } = await tx.execute(
    `SELECT count(*) AS present FROM sqlite_master WHERE type = 'table' AND name IN (${names.map(() => '?').join()})`,
    names,
  );
  return rows[0]?.present === names.length;
}

const closable = {
  generated_conversation: true,
  generated_summary: true,
  generated_research: true,
} as const;
const resultKinds = Object.keys(closable) as (keyof typeof closable)[];

/** SQL condition on a link `s`: its source can be closed without a write that
 * names the memory, and nothing else has closed the memory yet. */
const unmarkedClosable = `s.record_kind IN (${resultKinds.map(kind => `'${kind}'`).join()}, 'manual_history', '')
        AND NOT EXISTS (SELECT 1 FROM ${savedMemoryChanges} c WHERE c.memory_id = s.memory_id)
        AND NOT ${marked(exactMemoryMarker, 's.memory_id')} AND NOT ${marked(withdrawnMemoryMarker, 's.memory_id')}`;
/** The same, unless the memory itself already waits for a new review. */
const silentlyClosable = `${unmarkedClosable}
        AND NOT ${quarantined('s.memory_id')}`;

/** SQL condition: only memoriesOverClosedSources can tell about this memory. */
export const maybeOverClosedSource = (id: string) =>
  `EXISTS (SELECT 1 FROM ${savedMemorySources} s WHERE s.memory_id = ${id} AND ${silentlyClosable})`;

/** Memories over an AI result that no model may read any more, over a note whose
 * conversation was deleted, or over a transcript revision that a correction
 * replaced. A trigger writes down the last two while the app runs (see
 * savedMemoryClosures), so here they matter for the upgrade. Only those that
 * nothing else has taken out of use yet, and with `waiting` also those that wait
 * for a new review. The caller has checked hasSavedMemorySources. */
export async function memoriesOverClosedSources(
  tx: SqlExecutor,
  waiting = false,
) {
  const { rows } = await tx.execute(
    `SELECT s.record_kind AS kind, s.record_id AS id, s.memory_id AS memory,
        s.record_kind = '' AND s.record_id IN (SELECT json_extract(payload_json, '$.supersedesId') FROM transcript_segments
          WHERE json_extract(payload_json, '$.supersedesId') IS NOT NULL) AS replaced
      FROM ${savedMemorySources} s WHERE ${waiting ? unmarkedClosable : silentlyClosable}`,
  );
  const memories = new Set(
    rows.flatMap(row => (row.replaced === 1 ? [String(row.memory)] : [])),
  );
  const add = (kinds: readonly string[], closed: ReadonlySet<string>) => {
    for (const row of rows)
      if (kinds.includes(String(row.kind)) && closed.has(String(row.id)))
        memories.add(String(row.memory));
  };
  if (rows.some(row => row.kind === 'manual_history' || row.kind === ''))
    add(
      ['manual_history', ''],
      new Set(await listNotesWithoutConversation(tx)),
    );
  const results = resultKinds.filter(kind =>
    rows.some(row => row.kind === kind),
  );
  // That rule follows links in the catalog of saved answers. Without it no
  // answer was ever stored here.
  const { rows: catalog } = results.length
    ? await tx.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_artifacts'",
      )
    : { rows: [] };
  if (catalog.length) {
    const closedToMemory = await resultsClosedToMemory(tx);
    for (const kind of results) {
      const ids = new Set(
        rows.flatMap(row => (row.kind === kind ? [String(row.id)] : [])),
      );
      const closed = await closedToMemory(kind, [...ids]);
      add([kind], closed);
      // Also while the deletion of what the result was built on is not finished:
      // the memory of a visit holds the text of the questions over that result.
      const open = [...ids].flatMap(id => (closed.has(id) ? [] : { kind, id }));
      const deleted = await listSavedResultsOnDeletedRecord(tx, open);
      add([kind], new Set([...deleted].map(({ id }) => id)));
    }
  }
  if (!memories.size) return [];
  // And the memories over these, which no mark reaches before theirs is written.
  const { rows: all } = await tx.execute(
    `SELECT id FROM (WITH RECURSIVE over(id) AS (SELECT value FROM json_each(?)
        UNION SELECT s.memory_id FROM over JOIN ${savedMemorySources} s ON s.record_id = over.id AND s.record_kind = 'reviewed_memory'
      ) SELECT id FROM over) WHERE NOT EXISTS (SELECT 1 FROM ${savedMemoryChanges} c WHERE c.memory_id = id)${waiting ? '' : ` AND NOT ${quarantined('id')}`}`,
    [JSON.stringify([...memories])],
  );
  return all.map(row => String(row.id));
}

/** Keep that these memories lost a source. A conversation can be shown again
 * after its deletion, and the memory must not return with it. A memory whose
 * own parent cannot be verified has a mark of its own, which asks for a new
 * review. The caller has checked hasSavedMemorySources. */
export async function recordMemoriesOverClosedSources(tx: SqlExecutor) {
  const closed = await memoriesOverClosedSources(tx);
  if (!closed.length) return;
  const parents = await memoryParentQuarantineSources(tx);
  const ids: string[] = [];
  for (const id of closed) {
    const { rows } = await tx.execute(
      'SELECT record_json FROM agent_memory_records WHERE id = ?',
      [id],
    );
    // An unreadable row must not keep the person from deleting a conversation.
    const verifiable = await Promise.resolve()
      .then(() =>
        memoryParentAvailable(
          tx,
          decodeAgentMemoryRecord(rows[0]?.record_json),
          parents,
        ),
      )
      .catch(() => true);
    if (verifiable) ids.push(id);
  }
  if (ids.length)
    await tx.execute(
      `INSERT INTO ${savedMemoryChanges} (memory_id) SELECT value FROM json_each(?) WHERE true ON CONFLICT (memory_id) DO NOTHING`,
      [JSON.stringify(ids)],
    );
}

/** The same in the transaction that takes a conversation away. */
export async function closeMemoriesOfConversation(tx: SqlExecutor) {
  if (await hasSavedMemorySources(tx))
    await recordMemoriesOverClosedSources(tx);
}

/** Memories whose row outlives their use: the person deleted the memory, or a
 * source of it was edited, deleted or closed, also before a read of the memories
 * has written that down. A read may run before the marker schema exists. */
export async function unusableAgentMemoryIds(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'typed_deletion_markers'",
  );
  if (!rows.length) return new Set<unknown>();
  const unusable = new Set<unknown>([
    ...(await exactAgentMemoryDeletionRevision(tx)),
    ...(await withdrawnAgentMemoryIds(tx)),
  ]);
  if (!(await hasSavedMemorySources(tx))) return unusable;
  const closed = await tx.execute(
    `SELECT memory_id FROM ${savedMemoryChanges}`,
  );
  for (const row of closed.rows) unusable.add(row.memory_id);
  for (const id of await memoriesOverClosedSources(tx, true)) unusable.add(id);
  return unusable;
}
