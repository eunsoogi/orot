import '../../../test-support/mocks/conversationExecution';
import { t } from '../../i18n';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { assertRetainedRecordsCurrent } from '../retainedRecordFreshness';
import {
  contents,
  deleteMemory,
  launch,
} from '../testSupport/deletedMemoryText';
import { starts } from '../testSupport/freshStarts';
import {
  insertMemory,
  listedMemories,
  memoryOver,
  removals,
  removeSource,
  reviewStates,
  saveMemoriesOver,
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

const listedIds = async (db: SqlDatabase) =>
  (await listedMemories(db)).map(row => row.id).sort();
const all = [...reviewStates].sort();
type Memory = Awaited<ReturnType<typeof openMemory>>;

/** Every way in which a model or a tool reaches a memory. */
async function expectUnused(
  db: SqlDatabase,
  memory: Memory,
  records: Awaited<ReturnType<typeof saveMemoriesOver>>,
) {
  expect(await memory.recall('Synthetic', { minSimilarity: 0 })).toEqual([]);
  expect(await new SqlCipherAgentMemoryStorage(db).listRecords()).toEqual([]);
  for (const { id, text, meta } of records) {
    expect(await memory.getById(id)).toBeNull();
    expect(await memory.getByKey(meta.memoryKey)).toBeNull();
    // A result that cites the memory cannot serve as evidence either.
    await expect(
      assertRetainedRecordsCurrent(
        db,
        [
          {
            kind: 'reviewed_memory',
            id,
            revision: fingerprint({ text, meta }),
          },
        ],
        createManualHistoryRepository(db),
      ),
    ).rejects.toThrow();
  }
}

test.each(removals)(
  'no model or tool gets a listed memory without its %s',
  async removal => {
    let records: Awaited<ReturnType<typeof saveMemoriesOver>>;
    await starts(
      async db => {
        await launch(db);
        records = await saveMemoriesOver(db, removal);
        // This engine loaded the memories while they could still be used.
        const memory = await openMemory(db);
        expect(
          await memory.recall('Synthetic', { minSimilarity: 0 }),
        ).toHaveLength(records.length);
        await removeSource(db, removal);
        await expectUnused(db, memory, records);
        expect(await listedIds(db)).toEqual(all);
        await expectUnused(db, memory, records);
        await memory.close();
        expect(await listedIds(db)).toEqual(all);
      },
      async db => {
        await launch(db);
        expect(await listedIds(db)).toEqual(all);
        const memory = await openMemory(db);
        await expectUnused(db, memory, records);
        // Compaction writes back only what the engine holds. It must keep these.
        await new SqlCipherAgentMemoryStorage(db).compact([]);
        await memory.close();
        expect(await listedIds(db)).toEqual(all);
      },
    );
  },
);

test('a memory left by an earlier build is kept once, and later reads write nothing', async () => {
  const state = async (db: SqlDatabase) =>
    (
      await db.execute(
        'SELECT total_changes() AS changes, (SELECT schema_version FROM pragma_schema_version) AS schema',
      )
    ).rows;
  await starts(
    async db => {
      await launch(db);
      // The source went, and no read of the memories followed.
      await insertMemory(db, memoryOver('memory', [{ id: 'gone' }]));
      await db.execute(
        "INSERT INTO agent_memory_removed_sources VALUES ('gone'), ('removed-earlier')",
      );
    },
    async db => {
      await launch(db);
      expect(await listedIds(db)).toEqual(['memory']);
      const before = await state(db);
      expect(await listedIds(db)).toEqual(['memory']);
      await new SqlCipherAgentMemoryStorage(db).listRecords();
      expect(await state(db)).toEqual(before);
    },
    async db => {
      await launch(db);
      const before = await state(db);
      expect(await listedIds(db)).toEqual(['memory']);
      expect(await state(db)).toEqual(before);
    },
  );
});

test.each(['after', 'before'] as const)(
  'a memory that the person deletes %s its source goes stays deleted without its text',
  async order => {
    const [id] = reviewStates;
    const expectGone = async (db: SqlDatabase) => {
      expect(await listedIds(db)).toEqual(all.filter(kept => kept !== id));
      expect(JSON.stringify(await contents(db))).not.toContain(
        `Synthetic  memory ${id}`,
      );
    };
    await starts(
      async db => {
        await launch(db);
        await saveMemoriesOver(db, 'recording');
        if (order === 'before') expect(await deleteMemory(db, id)).toBe(true);
        await removeSource(db, 'recording');
        if (order === 'after') expect(await deleteMemory(db, id)).toBe(true);
        await expectGone(db);
      },
      async db => {
        await launch(db);
        await expectGone(db);
      },
    );
  },
);

test.each(removals)(
  'a memory that the person never approved goes with its %s',
  removal =>
    starts(async db => {
      await launch(db);
      const [approved] = await saveMemoriesOver(db, removal);
      const { sourceReferences } = approved!.meta.provenance;
      await insertMemory(
        db,
        memoryOver('extracted', sourceReferences, 'unreviewed'),
      );
      await removeSource(db, removal);
      expect(await listedIds(db)).toEqual(all);
      expect((await storedMemories(db)).map(row => row.id)).toEqual(all);
    }),
);

test('a memory about a memory whose source went is kept in the same read', () =>
  starts(async db => {
    await launch(db);
    await insertMemory(db, memoryOver('about', [{ id: 'memory' }]));
    await insertMemory(db, memoryOver('memory', [{ id: 'gone' }]));
    await db.execute(
      "INSERT INTO agent_memory_removed_sources VALUES ('gone')",
    );
    expect(await listedIds(db)).toEqual(['about', 'memory']);
    expect(await new SqlCipherAgentMemoryStorage(db).listRecords()).toEqual([]);
  }));

test('only a memory without readable text says that its text cannot be shown', () =>
  starts(async db => {
    await launch(db);
    const source = { id: 'generated-artifact:generated_summary:gone' };
    await insertMemory(db, memoryOver('readable', [source]));
    await insertMemory(db, memoryOver('unknown', [source], 'unreviewed'));
    const rows = await listedMemories(db);
    expect(rows.map(row => [row.id, row.text])).toEqual([
      ['readable', 'Synthetic  memory readable\nsecond line  '],
      ['unknown', t('savedMemory.quarantinedParent')],
    ]);
    expect(rows[1]).not.toHaveProperty('historicalSnapshot');
  }));

test('erasing all memories also erases those kept without their source', () =>
  starts(async db => {
    await launch(db);
    await saveMemoriesOver(db, 'recording');
    await removeSource(db, 'recording');
    const memory = await openMemory(db);
    expect(await memory.forgetAll()).toBe(all.length);
    await memory.close();
    expect(await storedMemories(db)).toEqual([]);
    expect(await listedIds(db)).toEqual([]);
  }));
