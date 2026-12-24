import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import { starts } from '../testSupport/freshStarts';
import {
  contents,
  deleteMemory,
  erasedInPlace,
  launch,
  markOnly,
  memoryRecord,
  saveMemory,
  tablesWithText,
  withdraw,
} from '../testSupport/deletedMemoryText';

/** Definitions of the build that first installed these triggers at startup. */
const earlierTriggers = {
  journal_source_agent_memory_records_UPDATE: `CREATE TRIGGER journal_source_agent_memory_records_UPDATE
        AFTER UPDATE ON agent_memory_records BEGIN
        UPDATE conversation_journal_epoch SET value = value + 1 WHERE id = 1;
        UPDATE conversation_operation_journal
        SET status = 'invalidated', input = NULL, refs = NULL, result = NULL, claim = NULL; END`,
  journal_source_conversation_invalid_summaries_INSERT: `CREATE TRIGGER journal_source_conversation_invalid_summaries_INSERT
        AFTER INSERT ON conversation_invalid_summaries BEGIN
        UPDATE conversation_journal_epoch SET value = value + 1 WHERE id = 1;
        UPDATE conversation_operation_journal
        SET status = 'invalidated', input = NULL, refs = NULL, result = NULL, claim = NULL; END`,
  conversation_preview_agent_memory_records_update:
    'CREATE TRIGGER conversation_preview_agent_memory_records_update AFTER UPDATE ON agent_memory_records BEGIN DELETE FROM conversation_request_previews; END',
};
const pending = [
  'conversation_operation_journal',
  'conversation_steering',
  'conversation_steering_bindings',
  'conversation_cold_resumes',
  'conversation_action_recovery',
  'conversation_action_recovery_claims',
  'conversation_request_previews',
];

/** What an answer in progress and an interrupted one keep to continue. */
async function interruptWork(database: SqlDatabase) {
  for (const statement of [
    "conversation_requests (id, session_id, session_version, question, created_at, status) VALUES ('request', 'session', 0, 'Synthetic question', '2026-10-05T00:00:00.000Z', 'active')",
    "conversation_request_identities VALUES ('request')",
    "conversation_operation_journal VALUES ('request', 'run', 'operation', '{}', '[]', 'pending', 1, 'claim', NULL, NULL)",
    "conversation_steering VALUES ('request', 'run', 'steer', 1, 'Synthetic', 'accepted')",
    "conversation_steering_bindings VALUES ('request', 'run', 'operation', '{}', '{}', 1)",
    "conversation_cold_resumes VALUES ('request', '{}', '{}', 0)",
    "conversation_action_recovery VALUES ('request', '{}', 'staged', NULL, 0)",
    "conversation_action_recovery_claims VALUES ('request', '{}', 'process', 1)",
    "conversation_request_previews VALUES ('request', 'session', 0, 1, '{}', '{}', 'Synthetic')",
  ])
    await database.execute(`INSERT INTO ${statement}`);
}

async function work(database: SqlDatabase) {
  const all = await contents(database);
  return Object.fromEntries(
    ['conversation_journal_epoch', ...pending].map(name => [name, all[name]]),
  );
}

const definitions = async (database: SqlDatabase) =>
  Object.fromEntries(
    (
      await database.execute(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN (SELECT value FROM json_each(?))",
        [JSON.stringify(Object.keys(earlierTriggers))],
      )
    ).rows.map(row => [row.name, row.sql]),
  );

test.each(erasedInPlace)(
  'erasing a deleted memory keeps work in progress: %s',
  state =>
    starts(async database => {
      await launch(database);
      await saveMemory(database, state);
      await withdraw(database, state);
      await interruptWork(database);
      const before = await work(database);
      for (const name of pending) expect(before[name]).toHaveLength(1);
      expect(await deleteMemory(database)).toBe(true);
      expect(await tablesWithText(database)).toEqual([]);
      expect(await work(database)).toEqual(before);
    }),
);

const saved = memoryRecord('memory', 'withdrawn');
test.each([
  ['text', { ...saved, text: 'Changed text' }],
  ['metadata', { ...saved, meta: { ...saved.meta, kind: 'task_context' } }],
  ['importance', { ...saved, importance: 0.9 }],
])('a changed memory %s still ends work in progress', (_name, changed) =>
  starts(async database => {
    await launch(database);
    await saveMemory(database, 'withdrawn');
    await interruptWork(database);
    await database.execute(
      'UPDATE agent_memory_records SET record_json = ? WHERE id = ?',
      [JSON.stringify(changed), 'memory'],
    );
    const after = await work(database);
    // Recovery compares the epoch for equality, so any increase ends it.
    expect(after.conversation_journal_epoch).not.toEqual([{ id: 1, value: 0 }]);
    expect(after.conversation_operation_journal).toEqual([
      expect.objectContaining({ status: 'invalidated', input: null }),
    ]);
    for (const name of pending.slice(1))
      expect([name, after[name]]).toEqual([name, []]);
  }),
);

test('startup replaces an earlier build’s triggers once, before the cleanup', async () => {
  let before: Awaited<ReturnType<typeof work>>;
  let installed: Awaited<ReturnType<typeof definitions>>;
  let stored: Awaited<ReturnType<typeof contents>>;
  const version = async (database: SqlDatabase) =>
    (await database.execute('PRAGMA schema_version')).rows;
  let schema: Awaited<ReturnType<typeof version>>;
  await starts(
    async database => {
      await launch(database);
      installed = await definitions(database);
      for (const [name, sql] of Object.entries(earlierTriggers)) {
        await database.execute(`DROP TRIGGER ${name}`);
        await database.execute(sql);
      }
      expect(await definitions(database)).toEqual(earlierTriggers);
      await saveMemory(database, 'withdrawn');
      await markOnly(database);
      await interruptWork(database);
      before = await work(database);
    },
    async database => {
      await launch(database);
      expect(await definitions(database)).toEqual(installed);
      expect(installed).not.toEqual(earlierTriggers);
      expect(await tablesWithText(database)).toEqual([]);
      // The start ends the request, which ran when the app ended. The earlier
      // triggers would also have removed its preview and moved the epoch.
      const {
        conversation_journal_epoch,
        conversation_request_previews,
        conversation_steering,
      } = before;
      expect(await work(database)).toMatchObject({
        conversation_journal_epoch,
        conversation_request_previews,
        conversation_steering,
      });
      stored = await contents(database);
      schema = await version(database);
    },
    async database => {
      const changes = async () =>
        (await database.execute('SELECT total_changes() AS n')).rows;
      const written = await changes();
      await launch(database);
      expect(await version(database)).toEqual(schema);
      expect(await changes()).toEqual(written);
      expect(await contents(database)).toEqual(stored);
    },
  );
});
