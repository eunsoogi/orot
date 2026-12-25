import '../../../test-support/mocks/conversationExecution';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { audioSource } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { deleteMemory, launch } from '../testSupport/deletedMemoryText';
import {
  asBefore,
  deletingTriggers,
  nameOf,
  schema,
} from '../testSupport/earlierMemoryBuild';
import { starts } from '../testSupport/freshStarts';
import {
  at,
  insertMemory,
  listedMemories,
  memoryOver,
  storedMemories,
} from '../testSupport/memoriesOverSources';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

/** Every row that says something about a memory. */
const memoryState = async (db: SqlDatabase) => {
  const tables = (await schema(db)).filter(
    row =>
      String(row.sql).startsWith('CREATE TABLE') &&
      /^(saved_memory_|agent_memory_|memory_parent_|typed_deletion_)/.test(
        String(row.name),
      ),
  );
  const rows: Record<string, unknown> = {};
  for (const { name } of tables)
    rows[String(name)] = (await db.execute(`SELECT * FROM ${name}`)).rows;
  return rows;
};

const use = async (db: SqlDatabase) =>
  Object.fromEntries(
    (await listedMemories(db)).map(row => [
      row.id,
      row.unavailableReason ?? 'usable',
    ]),
  );

/** A database of the previous build with memories over kept and deleted sources. */
async function earlierBuild(db: SqlDatabase) {
  await launch(db);
  await asBefore(db);
  const repository = createRecordRepository(db);
  const recordings = ['kept-record', 'gone-record', 'forgotten-record'];
  for (const [index, id] of recordings.entries())
    await repository.put('source_record', {
      ...audioSource(id),
      contentHash: `sha256:${`${index}`.repeat(64)}`,
    });
  const over = (id: string, record: string, kind = 'source_record') =>
    insertMemory(db, memoryOver(id, [{ id: record, kind }]));
  await over('kept', 'kept-record');
  await over('gone', 'gone-record');
  await over('forgotten', 'forgotten-record');
  await over('over-kept', 'kept', 'reviewed_memory');
  await over('over-gone', 'gone', 'reviewed_memory');
  expect(await deleteMemory(db, 'forgotten')).toBe(true);
  // The previous build removed the record and left the memory in use.
  await db.execute("DELETE FROM source_records WHERE id = 'gone-record'");
  const stored = await storedMemories(db);
  expect(stored).toHaveLength(4);
  return stored;
}
const expected = {
  kept: 'usable',
  'over-kept': 'usable',
  gone: 'source_removed',
  'over-gone': 'source_removed',
};

test('an upgrade keeps every memory, brings none back and runs once', async () => {
  let stored: Awaited<ReturnType<typeof storedMemories>>;
  let state: Awaited<ReturnType<typeof memoryState>>;
  await starts(
    async db => {
      stored = await earlierBuild(db);
    },
    async db => {
      await launch(db);
      // At once, before the first read of the memories.
      const { rows } = await db.execute(
        'SELECT memory_id FROM saved_memory_changes ORDER BY memory_id',
      );
      expect(rows.map(row => row.memory_id)).toEqual(['gone', 'over-gone']);
      expect(await use(db)).toEqual(expected);
      expect(await storedMemories(db)).toEqual(stored);
      state = await memoryState(db);
      const triggers = (await schema(db)).filter(row =>
        deletingTriggers.some(trigger => nameOf(trigger) === row.name),
      );
      expect(triggers).toEqual([]);
    },
    async db => {
      const before = await schema(db);
      const version = await db.execute('PRAGMA schema_version');
      await launch(db);
      expect(await schema(db)).toEqual(before);
      expect(await db.execute('PRAGMA schema_version')).toEqual(version);
      expect(await memoryState(db)).toEqual(state);
      expect(await use(db)).toEqual(expected);
      expect(await memoryState(db)).toEqual(state);
      // The links that the upgrade filled are followed from now on.
      await db.execute(
        `UPDATE source_records SET payload_json = json_set(payload_json, '$.title', ?) WHERE id = 'kept-record'`,
        [at],
      );
      expect(new Set(Object.values(await use(db)))).toEqual(
        new Set(['source_removed']),
      );
      expect(await storedMemories(db)).toEqual(stored);
    },
  );
});

test.each([
  'CREATE TRIGGER period_record_deleted_reviewed_memory_',
  'CREATE TRIGGER saved_memory_change_fenced',
  'INSERT INTO saved_memory_changes',
  'CREATE TRIGGER saved_memory_links_saved',
])(
  'an upgrade that fails at %s leaves nothing, and the next one works',
  async step => {
    let stored: Awaited<ReturnType<typeof storedMemories>>;
    await starts(
      async db => {
        stored = await earlierBuild(db);
      },
      async (db, failAt) => {
        const followed = async () =>
          (await schema(db)).filter(row =>
            /\bsaved_memory_\w/.test(String(row.sql)),
          );
        expect(await followed()).toEqual([]);
        failAt(step);
        await expect(launch(db)).rejects.toThrow('full');
        expect(await followed()).toEqual([]);
        expect(await storedMemories(db)).toEqual(stored);
      },
      async db => {
        await launch(db);
        expect(await use(db)).toEqual(expected);
        expect(await storedMemories(db)).toEqual(stored);
      },
    );
  },
);
