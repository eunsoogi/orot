import '../../../test-support/mocks/conversationExecution';
import {
  createManualHistoryRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import {
  audioSource,
  healthObservation,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { unusableAgentMemoryIds } from '../savedMemorySourceState';
import { deleteMemory, launch } from '../testSupport/deletedMemoryText';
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

const cites = (kind: string, id: string) =>
  `EXISTS (SELECT 1 FROM json_each(record_json, '$.meta.provenance.sourceReferences') s WHERE json_extract(s.value, '$.kind') = '${kind}' AND json_extract(s.value, '$.id') = ${id})`;
const forget = (kind: string, id: string) =>
  `BEGIN DELETE FROM agent_memory_records WHERE ${cites(kind, id)}; END`;
/** The triggers of earlier builds that deleted a memory with its source. */
const deleting = [
  `memory_history_source_removed AFTER DELETE ON manual_history_entries ${forget('manual_history', 'OLD.id')}`,
  `memory_history_source_changed AFTER UPDATE ON manual_history_entries WHEN OLD.payload_json IS NOT NEW.payload_json ${forget('manual_history', 'OLD.id')}`,
  `memory_history_source_superseded AFTER INSERT ON manual_history_entries WHEN NEW.supersedes_id IS NOT NULL ${forget('manual_history', 'NEW.supersedes_id')}`,
  `memory_conversation_source_removed AFTER DELETE ON conversation_artifacts ${forget('conversation_user_statement', 'OLD.id')}`,
  `memory_conversation_source_changed AFTER UPDATE ON conversation_artifacts WHEN OLD.result_json IS NOT NEW.result_json ${forget('conversation_user_statement', 'OLD.id')}`,
  `memory_conversation_source_hidden AFTER UPDATE OF hidden ON conversation_artifact_sessions WHEN NEW.hidden = 1
    BEGIN DELETE FROM agent_memory_records WHERE EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.session_id = NEW.id AND ${cites('conversation_user_statement', 'a.id')}); END`,
  `visit_question_period_question_deleted AFTER DELETE ON visit_questions BEGIN
    DELETE FROM agent_memory_records WHERE json_extract(record_json, '$.meta.memoryKey') = 'visit-question-review:' || json_extract(OLD.payload_json, '$.appointmentId');
    DELETE FROM visit_question_periods WHERE question_id = OLD.id; END`,
];
const nameOf = (trigger: string) => trigger.slice(0, trigger.indexOf(' '));

const schema = async (db: SqlDatabase) =>
  (await db.execute('SELECT name, sql FROM sqlite_master ORDER BY name')).rows;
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

/** Give the database the schema with which the previous build left it. */
async function asBefore(db: SqlDatabase) {
  const added = (await schema(db)).filter(row =>
    /\bsaved_memory_\w/.test(String(row.sql)),
  );
  for (const type of ['TRIGGER', 'TABLE'])
    for (const { name, sql } of added)
      if (String(sql).startsWith(`CREATE ${type}`))
        await db.execute(`DROP ${type} ${name}`);
  for (const trigger of deleting) {
    await db.execute(`DROP TRIGGER IF EXISTS ${nameOf(trigger)}`);
    await db.execute(`CREATE TRIGGER ${trigger}`);
  }
}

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
        deleting.some(trigger => nameOf(trigger) === row.name),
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

test('an upgrade follows the rule for the cited sources of a question', () =>
  starts(
    async db => {
      await launch(db);
      await asBefore(db);
      const repository = createRecordRepository(db);
      const history = createManualHistoryRepository(db);
      const note = {
        ...{ kind: 'note' as const, title: 'Synthetic', details: 'Synthetic' },
        effectiveDate: { status: 'unknown' as const },
      };
      const [kept, replaced] = [
        await history.create(note),
        await history.create(note),
      ];
      const next = await history.correct(replaced.id, {
        ...note,
        details: 'Corrected',
      });
      const symptom = (id: string) =>
        db.execute(
          'INSERT INTO symptom_entries (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
          [
            ...[id, at, at, at],
            JSON.stringify({
              ...{ id, effectiveAt: at, recordedAt: at, ingestedAt: at },
              provenance: {
                origin: 'imported',
                source: { system: 'healthkit' },
                sourceRecordIds: [`sample-${id}`],
              },
            }),
          ],
        );
      await symptom('symptom');
      await symptom('deleted-symptom');
      await db.execute(
        "INSERT INTO legacy_symptom_deleted (id) VALUES ('deleted-symptom')",
      );
      await repository.put('health_observation', {
        ...healthObservation('derived', 'heart_rate', at),
        provenance: { origin: 'derived', sourceRecordIds: ['deleted-record'] },
      } as never);
      for (const [id, source, kind] of [
        ['kept-note', kept.id, 'manual_history'],
        ['next-note', next.id, 'manual_history'],
        ['replaced-note', replaced.id, 'manual_history'],
        ['symptom-row', 'symptom', 'symptom_entry'],
        ['symptom-sample', 'sample-symptom', 'symptom_entry'],
        ['deleted-symptom-row', 'deleted-symptom', 'symptom_entry'],
        ['deleted-symptom-sample', 'sample-deleted-symptom', 'symptom_entry'],
        ['derived-only', 'deleted-record', 'source_record'],
      ] as const)
        await insertMemory(db, memoryOver(id, [{ id: source, kind }]));
    },
    async db => {
      await launch(db);
      const unusable = [...(await unusableAgentMemoryIds(db))].sort();
      expect(unusable).toEqual([
        ...['deleted-symptom-row', 'deleted-symptom-sample'],
        ...['derived-only', 'replaced-note'],
      ]);
    },
  ));

test.each([
  'CREATE TRIGGER period_record_deleted_reviewed_memory_',
  'CREATE TRIGGER saved_memory_links_saved',
  'INSERT INTO saved_memory_changes',
  'CREATE TRIGGER saved_memory_change_fenced',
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
