import {
  createRecordRepository,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { audioSource } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { savedAgentMemoryDeletion } from '../../memory/savedAgentMemoryDeletion';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { manualHistoryMemory } from '../../memory/userStatementMemory';
import { setupMemoryParentQuarantine } from '../agentMemoryParentQuarantine';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import type { withSavedReports } from './savedReportsOverOneRecord';
import { saveResearch, type Fixture } from './savedResearchOverOneRecord';

export type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];
/** Every copy of the memory's words starts with this, also its embedding. */
export const secret = 'Zaubernuss';
const vector = 0.8675309;
const recordingId = '123e4567-e89b-12d3-a456-426614174001';
const at = '2026-10-01T02:00:00.000Z';
const note = {
  id: 'typed-note',
  title: `${secret} title`,
  details: `${secret} details`,
  recordedAt: at,
  effectiveDate: { status: 'unknown' as const },
};

/** Where a memory came from decides whether its row can be deleted. */
export const states = {
  withdrawn: { id: 'generated-artifact:generated_summary:health-summary' },
  'built on another AI result': {
    id: 'generated-artifact:generated_summary:health-summary',
  },
  // Its kind was never saved, so nothing says that the record is gone.
  'built on a deleted record': { id: 'gone' },
  'built on an existing record': { id: recordingId, kind: 'source_record' },
  'copied from a typed note': { id: note.id, kind: 'manual_history' },
} as const;
export type State = keyof typeof states;
export const erasedInPlace = (Object.keys(states) as State[]).filter(
  state => state !== 'built on an existing record',
);

export const memoryRecord = (id: string, state: State, words = secret) => {
  const { id: sourceId, ...typed } = states[state];
  const typedNote = state === 'copied from a typed note';
  return {
    id,
    text: typedNote ? manualHistoryMemory(note as never).text : `${words} text`,
    vector: [words === secret ? vector : 1],
    tags: [`${words} tag`],
    entities: [`${words} entity`],
    importance: 0.5,
    createdAt: Date.parse(at),
    reinforcements: 0,
    meta: {
      memoryKey: typedNote
        ? `manual-history-memory:${note.id}`
        : `${words} key`,
      kind: typedNote ? 'task_context' : 'reviewed_interaction',
      extra: { nested: `${words} metadata` },
      provenance: {
        sourceIds: [sourceId],
        ...('kind' in typed && {
          sourceReferences: [{ id: sourceId, kind: typed.kind }],
        }),
        sourceDates: [{ sourceId, date: at }],
        reviewState: typedNote ? 'user_stated' : 'human_reviewed',
      },
    },
  };
};

export const launch = (database: SqlDatabase) =>
  completeCanonicalLocalStorageSetup(
    database,
    createRecordRepository(database),
    () => true,
  );

export async function saveMemory(
  db: SqlDatabase,
  state: State,
  id = 'memory',
  words = secret,
) {
  if (state === 'built on an existing record')
    await createRecordRepository(db).put(
      'source_record',
      audioSource(recordingId),
    );
  if (state === 'copied from a typed note')
    await db.execute(
      "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json) VALUES (?, 'note', 0, ?, ?, ?)",
      [note.id, at, at, JSON.stringify(note)],
    );
  const record = memoryRecord(id, state, words);
  await db.execute(
    'INSERT INTO agent_memory_records(id, record_json) VALUES (?, ?)',
    [id, JSON.stringify(record)],
  );
  return record;
}

/** The source of a withdrawn memory stops being verifiable after the memory, and
 * the results that cite it, were saved. */
export async function withdraw(db: SqlDatabase, state: State, id = 'memory') {
  if (state !== 'withdrawn') return;
  await setupMemoryParentQuarantine(db);
  await db.execute('INSERT INTO memory_parent_quarantine VALUES (?, ?)', [
    id,
    'synthetic-revision',
  ]);
}

export const listed = async (db: SqlDatabase) =>
  (await readSavedLocalMemoryDatabase(db, () => true)).map(row => row.id);

/** Delete as the saved-memory screen does. */
export async function deleteMemory(db: SqlDatabase, id = 'memory') {
  const rows = await readSavedLocalMemoryDatabase(db, () => true);
  const remove = savedAgentMemoryDeletion(rows.find(row => row.id === id)!);
  return remove?.(() => true);
}

/** What an earlier build left behind: the marker, and the row as it was. */
export const markOnly = (db: SqlDatabase, id = 'memory') =>
  db.execute(
    "INSERT INTO typed_deletion_markers VALUES ('saved_agent_memory', ?, 'reviewed_memory')",
    [id],
  );

/** Every row of every table, and the tables that hold the memory's words. The
 * typed note is the person's own original. */
export async function contents(db: SqlExecutor) {
  const { rows } = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  );
  const all: Record<string, unknown[]> = {};
  for (const { name } of rows)
    all[String(name)] = (await db.execute(`SELECT * FROM "${name}"`)).rows;
  return all;
}
export const tablesWithText = async (db: SqlExecutor) =>
  tablesHoldingText(await contents(db));
export const tablesHoldingText = (all: Record<string, unknown[]>) =>
  Object.entries(all)
    .filter(([name]) => name !== 'manual_history_entries')
    .filter(([, rows]) => {
      const text = JSON.stringify(rows);
      return text.includes(secret) || text.includes(String(vector));
    })
    .map(([name]) => name);

/** Saved results of every kind, an answer without a completion receipt and a
 * tool step, each of which cites the memory. */
export async function citeMemory(
  f: Fixture,
  { id, text, meta }: ReturnType<typeof memoryRecord>,
) {
  const revision = fingerprint({ text, meta });
  const source = {
    reference: {
      ...f.personal.reference,
      sourceKind: 'reviewed_memory' as const,
      sourceId: id,
      evidenceId: id,
      sourceRevision: revision,
      evidenceRevision: revision,
    },
    records: [{ kind: 'reviewed_memory' as const, id, revision }],
  };
  await saveResearch(f, source);
  const cites = [
    ['conversation_artifact_sources', ['typed', 'legacy', 'visit']],
    ['symptom_summary_sources', ['health-summary', 'standalone-possibility']],
  ] as const;
  await f.save('memory-chat', {
    sources: [source],
    citations: [source.reference],
  });
  await f.save(
    'memory-draft',
    { sources: [source], citations: [source.reference] },
    false,
  );
  for (const [table, ids] of cites)
    for (const result of ids)
      await f.db.execute(
        `INSERT INTO ${table} VALUES (?, 'reviewed_memory', ?)`,
        [result, id],
      );
  await f.db.execute(
    "INSERT INTO conversation_tool_events VALUES ('selected', 'memory-chat', ?, 'run', 'call', '{}')",
    [at],
  );
  await f.db.execute(
    "INSERT INTO conversation_tool_dependencies VALUES ('memory-chat', 'selected', 'run', 'call', 'reviewed_memory', ?)",
    [id],
  );
}
