import type { SqlDatabase } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  settleConversationSessionList,
  setupConversationSessionList,
} from '../conversationSessionList';
import { listConversationSessionPage } from '../conversationSessionPages';
import {
  aggregateSessions,
  pagedSessions,
  pendingCount,
  seed,
} from '../testSupport/sessionListFixture';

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

test('an index written before the stored total gains it once and drops unlisted sessions', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await seed(database);
    const expected = await aggregateSessions(database);
    while (await settleConversationSessionList(database));
    // The earlier index also held hidden and treatment sessions, uncounted.
    await database.execute('DROP TABLE conversation_session_list_total');
    for (const event of ['insert', 'delete'])
      await database.execute(
        `DROP TRIGGER conversation_session_list_total_${event}`,
      );
    await database.execute(
      `INSERT INTO conversation_session_list (session_id, updated_at)
         SELECT id, '2026-10-01T00:30:00.000Z' FROM conversation_artifact_sessions
         WHERE id NOT IN (SELECT session_id FROM conversation_session_list)`,
    );
    await database.transaction(tx => setupConversationSessionList(tx));
    const total = async () =>
      (await listConversationSessionPage(database, undefined, 2)).total;
    expect(await total()).toBe(expected.length);
    expect(await pagedSessions(database, 2)).toEqual(expected);
    const version = await database.execute('PRAGMA schema_version');
    await database.transaction(tx => setupConversationSessionList(tx));
    expect(await database.execute('PRAGMA schema_version')).toEqual(version);
    expect(await total()).toBe(expected.length);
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
