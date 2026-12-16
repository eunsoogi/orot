import type { SqlDatabase } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { listConversationSessionPage } from '../conversationSessionPages';
import {
  settleConversationSessionList,
  setupConversationSessionList,
} from '../conversationSessionList';
import { removedMaterialQuestionCurrent } from '../removedMaterialQuestion';
import { treatmentSessionPrefix } from '../treatmentSessionIdentity';

// The aggregate History query on main before the activity record (#4058), kept as the oracle.
async function aggregateSessions(database: SqlDatabase) {
  const result = await database.execute(
    `SELECT s.id, s.version, MAX(a.created_at) AS updated_at
     FROM conversation_artifact_sessions s
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
     JOIN (SELECT session_id, created_at FROM conversation_artifacts
       UNION ALL SELECT q.session_id, q.created_at FROM conversation_removed_material_questions q
         WHERE ${removedMaterialQuestionCurrent}
       UNION ALL SELECT session_id, created_at FROM conversation_direct_photo_replies
       UNION ALL SELECT session_id, created_at FROM conversation_tool_events
       UNION ALL SELECT session_id, created_at FROM conversation_task_cards
       UNION ALL SELECT session_id, created_at FROM conversation_voice_end_markers INDEXED BY conversation_voice_end_markers_timeline
       UNION ALL SELECT r.session_id, r.created_at FROM conversation_requests r JOIN conversation_artifact_sessions rs ON rs.id = r.session_id AND rs.version = r.session_version WHERE r.status IN ('active', 'interrupted') OR (r.status = 'completed' AND r.local_outcome_json IS NOT NULL)) a ON a.session_id = s.id
     WHERE s.hidden = 0 AND typeof(s.id) = 'text' AND length(s.id) > 0
       AND s.id NOT LIKE ?
       AND typeof(s.version) = 'integer' AND s.version BETWEEN 0 AND 9007199254740991
       AND a.created_at = strftime('%Y-%m-%dT%H:%M:%fZ', julianday(a.created_at))
     GROUP BY s.id, s.version
     ORDER BY updated_at DESC, s.id DESC`,
    [`${treatmentSessionPrefix}%`],
  );
  return result.rows.map(row => ({
    id: row.id,
    updatedAt: row.updated_at,
    version: row.version,
  }));
}

async function pagedSessions(database: SqlDatabase, limit: number) {
  const items: unknown[] = [];
  let cursor: { updatedAt: string; id: string } | undefined;
  do {
    const page = await listConversationSessionPage(database, cursor, limit);
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

async function pendingCount(database: SqlDatabase) {
  const result = await database.execute(
    'SELECT count(*) AS n FROM conversation_session_list_pending',
  );
  return result.rows[0]!.n;
}

async function expectSameAsAggregate(database: SqlDatabase) {
  const expected = await aggregateSessions(database);
  for (const limit of [1, 2, 50])
    expect(await pagedSessions(database, limit)).toEqual(expected);
  expect((await listConversationSessionPage(database)).total).toBe(
    expected.length,
  );
  return expected;
}

const at = (minute: number) =>
  new Date(Date.UTC(2026, 9, 1, 0, minute)).toISOString();

async function seed(database: SqlDatabase) {
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  const run = (sql: string, params: (string | number)[] = []) =>
    database.execute(sql, params);
  for (const id of ['answer', 'tool', 'card', 'voice', 'photo', 'request']) {
    await run(
      'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
      [id, generation],
    );
  }
  await run(
    'INSERT INTO conversation_artifact_sessions (id, generation, hidden) VALUES (?, ?, 1)',
    ['hidden', generation],
  );
  await run(
    'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
    [`${treatmentSessionPrefix}synthetic`, generation],
  );
  await run(
    'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
    ['older-generation', generation - 1],
  );
  for (const [id, session, minute] of [
    ['a1', 'answer', 1],
    ['a2', 'answer', 9],
    ['h1', 'hidden', 30],
    ['t1', `${treatmentSessionPrefix}synthetic`, 31],
    ['g1', 'older-generation', 32],
  ] as const)
    await run(
      'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
      [id, session, at(minute), '{}'],
    );
  // A non-canonical time never orders History.
  await run(
    "INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES ('bad', 'answer', 'broken', '{}')",
  );
  await run(
    "INSERT INTO conversation_tool_events VALUES ('tool', 'm', ?, 'run', 'call', '{}')",
    [at(3)],
  );
  await run(
    "INSERT INTO conversation_task_cards VALUES ('card', 'task', ?, 0, '{}')",
    [at(4)],
  );
  await run(
    "INSERT INTO conversation_voice_end_markers VALUES ('voice', 'end', ?, 7)",
    [at(4)],
  );
  await run(
    "INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text) VALUES ('p1', 'photo', ?, 'reply')",
    [at(6)],
  );
  await run(
    "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES ('r1', 'request', 0, 'q', ?, 'active')",
    [at(7)],
  );
  return { storage, generation, run };
}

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

test('an interrupted settle resumes without duplicates or missing sessions', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await seed(database);
    const expected = await aggregateSessions(database);
    const failing = {
      execute: database.execute.bind(database),
      transaction: (operation: Parameters<SqlDatabase['transaction']>[0]) =>
        database.transaction(async tx => {
          let statements = 0;
          await operation({
            ...tx,
            commit: tx.commit.bind(tx),
            rollback: tx.rollback.bind(tx),
            async execute(sql, params) {
              const result = await tx.execute(sql, params);
              if (++statements === 3)
                throw new Error('Synthetic interruption.');
              return result;
            },
          });
        }),
    } as SqlDatabase;
    const before = await pendingCount(database);
    await expect(settleConversationSessionList(failing, 2)).rejects.toThrow(
      'Synthetic interruption.',
    );
    expect(await pendingCount(database)).toBe(before);
    expect(await pagedSessions(database, 2)).toEqual(expected);
    while (await settleConversationSessionList(database, 2));
    expect(await pendingCount(database)).toBe(0);
    const records = await database.execute(
      'SELECT session_id, count(*) AS n FROM conversation_session_list GROUP BY session_id HAVING n > 1',
    );
    expect(records.rows).toEqual([]);
    expect(await pagedSessions(database, 2)).toEqual(expected);
  });
});

test('an upgrade keeps existing conversations listed and marks them for settling once', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await seed(database);
    const expected = await aggregateSessions(database);
    while (await settleConversationSessionList(database));
    // Simulate a database from before the record existed.
    await database.execute('DROP TABLE conversation_session_list');
    await database.transaction(tx => setupConversationSessionList(tx));
    expect(await pendingCount(database)).toBe(
      (
        await database.execute(
          'SELECT count(*) AS n FROM conversation_artifact_sessions',
        )
      ).rows[0]!.n,
    );
    expect(await pagedSessions(database, 2)).toEqual(expected);
    // Repeating setup neither re-marks settled sessions nor changes the schema.
    while (await settleConversationSessionList(database));
    const version = await database.execute('PRAGMA schema_version');
    await database.transaction(tx => setupConversationSessionList(tx));
    expect(await database.execute('PRAGMA schema_version')).toEqual(version);
    expect(await pendingCount(database)).toBe(0);
    expect(await pagedSessions(database, 2)).toEqual(expected);
  });
});

test('a settled first page reads the activity index with a fixed statement', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await seed(database);
    while (await settleConversationSessionList(database));
    const plan = await database.execute(
      `EXPLAIN QUERY PLAN SELECT l.session_id FROM conversation_session_list l
       ORDER BY l.updated_at DESC, l.session_id DESC LIMIT 51`,
    );
    expect(JSON.stringify(plan.rows)).toContain(
      'conversation_session_list_activity',
    );
    expect(JSON.stringify(plan.rows)).not.toContain('TEMP B-TREE');
  });
});
