import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { conversationWorkflowContinuationFixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { setupConversationOperationJournal } from '../conversationOperationJournalSchema';

const REQUEST_GUARD = 'journal_conversation_requests_removed';

/** One stable facade per connection; `failOn` rejects the next matching statement. */
function facade(database: SqlDatabase) {
  const control: { failOn?: RegExp } = {};
  const wrap = (executor: SqlExecutor): SqlExecutor => ({
    ...executor,
    execute: (sql, parameters) => {
      if (control.failOn?.test(sql)) {
        control.failOn = undefined;
        return Promise.reject(new Error('Injected setup failure'));
      }
      return executor.execute(sql, parameters);
    },
  });
  const db: SqlDatabase = {
    ...database,
    ...wrap(database),
    transaction: operation =>
      database.transaction(tx => operation({ ...tx, ...wrap(tx) })),
  };
  return { db, control };
}

async function schemaCookie(database: SqlDatabase) {
  return Number(
    (await database.execute('PRAGMA schema_version')).rows[0]?.schema_version,
  );
}

async function hasTrigger(database: SqlDatabase, name: string) {
  return (
    (
      await database.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?",
        [name],
      )
    ).rows.length > 0
  );
}

test('a setup certified on one connection is not reused by another connection with the same cookie', async () => {
  const first = await conversationWorkflowContinuationFixture();
  const second = await conversationWorkflowContinuationFixture();
  try {
    await setupConversationOperationJournal(
      facade(first.connection.database).db,
    );
    const certified = await schemaCookie(first.connection.database);

    // The second database keeps its epoch row but loses a journal guard, and
    // its cookie is made equal to the first connection's certified cookie.
    const other = second.connection.database;
    await other.execute('UPDATE conversation_journal_epoch SET value = 3');
    await other.execute(`DROP TRIGGER ${REQUEST_GUARD}`);
    await other.execute(`PRAGMA schema_version = ${certified}`);
    expect(await hasTrigger(other, REQUEST_GUARD)).toBe(false);

    await setupConversationOperationJournal(facade(other).db);
    expect(await hasTrigger(other, REQUEST_GUARD)).toBe(true);
    expect(
      (await other.execute('SELECT value FROM conversation_journal_epoch'))
        .rows,
    ).toEqual([{ value: 3 }]);
  } finally {
    first.connection.close();
    second.connection.close();
  }
});

test('a failed setup is not certified, so the next call repairs the schema', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const { db, control } = facade(f.connection.database);
    await setupConversationOperationJournal(db);
    await f.connection.database.execute(`DROP TRIGGER ${REQUEST_GUARD}`);

    control.failOn = new RegExp(
      `CREATE TRIGGER IF NOT EXISTS ${REQUEST_GUARD}`,
    );
    await expect(setupConversationOperationJournal(db)).rejects.toThrow(
      'Injected setup failure',
    );
    expect(control.failOn).toBeUndefined();
    expect(await hasTrigger(f.connection.database, REQUEST_GUARD)).toBe(false);

    await setupConversationOperationJournal(db);
    expect(await hasTrigger(f.connection.database, REQUEST_GUARD)).toBe(true);
  } finally {
    f.connection.close();
  }
});
