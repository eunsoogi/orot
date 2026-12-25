import '../../../test-support/mocks/conversationExecution';
import {
  createRecordRepository,
  STORAGE_TABLES,
  type SqlDatabase,
} from '@orot/storage';
import {
  audioSource,
  transcriptSegment,
  healthObservation,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import {
  deleteMemory,
  launch,
  tablesWithText,
} from '../testSupport/deletedMemoryText';
import { starts } from '../testSupport/freshStarts';
import {
  at,
  insertMemory,
  listedMemories,
  memoryOver,
  storedMemories,
} from '../testSupport/memoriesOverSources';
import { openMemory } from '../testSupport/memoryMadeFromRecord';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

const tables: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(STORAGE_TABLES).map(([kind, { table }]) => [kind, table]),
  ),
  manual_history: 'manual_history_entries',
};
/** The rows of a transcript are append-only and have a test of their own. */
const kinds = Object.keys(tables).filter(kind => kind !== 'transcript_segment');

/** A synthetic row of any table: every required column holds something. */
async function saveRow(db: SqlDatabase, table: string, id: string) {
  const { rows } = await db.execute(`PRAGMA table_info(${table})`);
  const payload = JSON.stringify({
    ...{ id, effectiveAt: at, recordedAt: at, ingestedAt: at },
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    ...{ details: at, questionText: at },
    ...{ recordingSourceId: 'recording', sourceRecordId: 'recording' },
    ...{ appointmentId: 'appointment', questionId: 'question', revision: 1 },
  });
  const value = (name: string, type: string) => {
    if (name === 'id') return id;
    if (name === 'payload_json') return payload;
    if (name === 'entry_kind') return 'note';
    if (/INT/i.test(type)) return 0;
    return /(_at|date)$/.test(name) ? at : `synthetic-${name}`;
  };
  const columns = rows.filter(
    row => row.notnull === 1 || row.pk || row.name === 'payload_json',
  );
  await db.execute(
    `INSERT INTO ${table}(${columns.map(row => row.name).join()})
      VALUES (${columns.map(() => '?').join()})`,
    columns.map(row => value(String(row.name), String(row.type))),
  );
}

/** What the memory text can hold of the record. */
const field = (kind: string) =>
  ({ appointment: '$.effectiveAt', visit_question: '$.questionText' })[kind] ??
  '$.details';
/** Every edit of a row is a new revision of it. */
const write = (db: SqlDatabase, kind: string, id: string, value: string) =>
  db.execute(
    `UPDATE ${tables[kind]} SET payload_json = json_set(payload_json, ?, ?,
      '$.revision', json_extract(payload_json, '$.revision') + 1) WHERE id = ?`,
    [field(kind), value, id],
  );
const remove = (db: SqlDatabase, kind: string, id: string) =>
  db.execute(`DELETE FROM ${tables[kind]} WHERE id = ?`, [id]);

/** What the open engine, the memory evidence and the list give of the memory. */
async function expectUse(
  db: SqlDatabase,
  engine: Awaited<ReturnType<typeof openMemory>> | undefined,
  usable: boolean,
) {
  const count = usable ? 1 : 0;
  if (engine)
    expect(await engine.recall('Synthetic', { minSimilarity: 0 })).toHaveLength(
      count,
    );
  const storage = new SqlCipherAgentMemoryStorage(db);
  expect(await storage.listRecords()).toHaveLength(count);
  for (let read = 0; read < 2; read++) {
    const [row, ...others] = await listedMemories(db);
    expect(others).toEqual([]);
    expect(row!.text).toBe('Synthetic  memory memory\nsecond line  ');
    expect(row!.unavailableReason).toBe(usable ? undefined : 'source_removed');
    if (!usable) expect(row).toMatchObject({ historicalSnapshot: true });
  }
}

async function open(db: SqlDatabase, kind: string, sourceId = 'basis') {
  await insertMemory(db, memoryOver('memory', [{ id: sourceId, kind }]));
  const engine = await openMemory(db);
  await expectUse(db, engine, true);
  return engine;
}

async function saveRows(db: SqlDatabase, kind: string) {
  await launch(db);
  if (kind === 'evidence_span')
    await createRecordRepository(db).put(
      'source_record',
      audioSource('recording'),
    );
  for (const id of ['basis', 'other']) await saveRow(db, tables[kind]!, id);
}

test.each(kinds)(
  'AI loses a memory over an edited %s, also after the edit is undone',
  async kind => {
    let stored: Awaited<ReturnType<typeof storedMemories>>;
    await starts(
      async db => {
        await saveRows(db, kind);
        const engine = await open(db, kind);
        stored = await storedMemories(db);
        await write(db, kind, 'other', 'after');
        await remove(db, kind, 'other');
        await expectUse(db, engine, true);

        await write(db, kind, 'basis', 'after');
        await write(db, kind, 'basis', at);
        await expectUse(db, engine, false);
        expect(await storedMemories(db)).toEqual(stored);
      },
      async db => {
        await launch(db);
        await expectUse(db, undefined, false);
        expect(await storedMemories(db)).toEqual(stored);
      },
    );
  },
);

test.each(kinds)(
  'AI loses a memory over a deleted %s, and the person can delete it',
  kind =>
    starts(
      async db => {
        await saveRows(db, kind);
        const engine = await open(db, kind);
        await remove(db, kind, 'basis');
        await expectUse(db, engine, false);
        const { rows } = await db.execute(
          `SELECT id FROM ${tables[kind]} ORDER BY id`,
        );
        expect(rows.map(row => row.id)).not.toContain('basis');
      },
      async db => {
        await launch(db);
        await expectUse(db, undefined, false);
        expect(await deleteMemory(db)).toBe(true);
        expect(await listedMemories(db)).toEqual([]);
        expect(await tablesWithText(db)).toEqual([]);
        expect(JSON.stringify(await storedMemories(db))).not.toContain(
          'second line',
        );
      },
      async db => {
        await launch(db);
        expect(await listedMemories(db)).toEqual([]);
      },
    ),
);

test.each(['corrected', 'deleted with its recording'])(
  'AI loses a memory over a transcript that is %s',
  change =>
    starts(async db => {
      await launch(db);
      const repository = createRecordRepository(db);
      for (const id of ['recording', 'other'])
        await repository.put('source_record', {
          ...audioSource(id),
          contentHash: `sha256:${id.length.toString(16).repeat(64)}`,
        });
      const segment = transcriptSegment('recording');
      await repository.transcripts.append([segment]);
      const engine = await open(db, 'transcript_segment', segment.id);
      await repository.delete('source_record', 'other');
      await expectUse(db, engine, true);
      if (change === 'corrected')
        await repository.transcripts.correct(segment.id, 'Synthetic', at);
      else await repository.delete('source_record', 'recording');
      await expectUse(db, engine, false);
    }),
);

const sample = 'synthetic-apple-health-sample';
const imported = (over: object = {}) => ({
  ...healthObservation('row', 'heart_rate', at),
  provenance: { origin: 'imported', sourceRecordIds: [sample] },
  ...over,
});

test.each(['row', sample])(
  'a memory that names an Apple Health record as %s follows it',
  id =>
    starts(async db => {
      await launch(db);
      const repository = createRecordRepository(db);
      await repository.put('health_observation', imported() as never);
      const engine = await open(db, 'health_observation', id);
      // The next sync stores the same sample again.
      await repository.put(
        'health_observation',
        imported({ ingestedAt: '2026-10-03T00:00:00.000Z' }) as never,
      );
      await expectUse(db, engine, true);
      await repository.delete('health_observation', 'row');
      await expectUse(db, engine, false);
      // The same sample imported again is not the record that was deleted.
      await repository.put('health_observation', imported() as never);
      await expectUse(db, engine, false);
    }),
);

test('a review or a new description of the source changes no content', () =>
  starts(async db => {
    await saveRows(db, 'symptom_entry');
    const engine = await open(db, 'symptom_entry');
    await db.execute(
      `UPDATE symptom_entries SET payload_json = json_set(payload_json, '$.reviewState.status', 'reviewed') WHERE id = 'basis'`,
    );
    await expectUse(db, engine, true);
  }));
