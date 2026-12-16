import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { settleConversationSessionList } from '../conversationSessionList';
import {
  at,
  expectSameAsAggregate,
  pendingCount,
  seed,
} from '../testSupport/sessionListFixture';

test('History lists the same sessions, times, versions and order as the aggregate while records are pending, settling and settled', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const { run } = await seed(database);
    const expected = await expectSameAsAggregate(database);
    expect(expected.map(item => item.id)).toEqual([
      'answer',
      'request',
      'photo',
      'voice',
      'card',
      'tool',
    ]);
    expect(await pendingCount(database)).not.toBe(0);
    // Settle one session at a time and compare at every step.
    while (await settleConversationSessionList(database, 1))
      await expectSameAsAggregate(database);
    await expectSameAsAggregate(database);
    expect(await pendingCount(database)).toBe(0);

    // Each change is visible at its own commit, whether or not it is settled.
    const changes: [string, (string | number)[]][] = [
      // An upsert and a replace override trigger conflict clauses; marking must still hold.
      [
        "INSERT INTO conversation_tool_events (session_id, message_id, created_at, run_id, call_id, event_json) VALUES ('tool', 'm', ?, 'run', 'call', '{}') ON CONFLICT (session_id, run_id, call_id) DO UPDATE SET event_json = excluded.event_json",
        [at(50)],
      ],
      [
        "INSERT OR REPLACE INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES ('a1', 'answer', ?, '{}')",
        [at(51)],
      ],
      [
        "UPDATE conversation_requests SET session_version = 1 WHERE id = 'r1'",
        [],
      ],
      [
        "UPDATE conversation_artifact_sessions SET version = 1 WHERE id = 'request'",
        [],
      ],
      [
        "UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = 'photo'",
        [],
      ],
      [
        "UPDATE conversation_artifact_sessions SET hidden = 0 WHERE id = 'photo'",
        [],
      ],
      ["DELETE FROM conversation_artifacts WHERE id = 'a2'", []],
      [
        "UPDATE conversation_requests SET status = 'cancelled' WHERE id = 'r1'",
        [],
      ],
      [
        "INSERT INTO conversation_tool_events VALUES ('card', 'm', ?, 'run2', 'call2', '{}')",
        [at(20)],
      ],
      ["DELETE FROM conversation_task_cards WHERE session_id = 'card'", []],
      ["DELETE FROM conversation_artifact_sessions WHERE id = 'voice'", []],
      [
        'UPDATE conversation_artifact_generation SET generation = generation + 1',
        [],
      ],
    ];
    for (const [sql, params] of changes) {
      await run(sql, params);
      await expectSameAsAggregate(database);
      await settleConversationSessionList(database, 1);
      await expectSameAsAggregate(database);
      while (await settleConversationSessionList(database));
      await expectSameAsAggregate(database);
    }
  });
});

test('a removed question leaves History in the same commit as its deletion, at every statement', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const { run, generation } = await seed(database);
    await run(
      'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
      ['question', generation],
    );
    // The question becomes current only once its answer is gone and the deletion is marked.
    await run(
      "INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES ('qa', 'question', ?, '{}')",
      [at(40)],
    );
    while (await settleConversationSessionList(database));
    const steps: string[] = [
      `INSERT INTO conversation_removed_material_questions VALUES ('qa', 'question', ${generation}, '${at(41)}', 'synthetic question')`,
      "INSERT INTO conversation_deleted_artifacts VALUES ('qa')",
      "DELETE FROM conversation_artifacts WHERE id = 'qa'",
      "DELETE FROM conversation_deleted_artifacts WHERE id = 'qa'",
      "INSERT INTO conversation_deleted_artifacts VALUES ('qa')",
      "INSERT INTO conversation_artifact_removed_sessions VALUES ('question')",
      "DELETE FROM conversation_artifact_removed_sessions WHERE id = 'question'",
      "DELETE FROM conversation_removed_material_questions WHERE id = 'qa'",
    ];
    const listed: boolean[] = [];
    for (const sql of steps) {
      await run(sql);
      const ids = (await expectSameAsAggregate(database)).map(item => item.id);
      listed.push(ids.includes('question'));
      while (await settleConversationSessionList(database));
      expect(
        (await expectSameAsAggregate(database)).map(item => item.id),
      ).toEqual(ids);
    }
    // Listed with its answer, then only while the retained question is current.
    expect(listed).toEqual([true, true, true, false, true, false, true, false]);
  });
});
