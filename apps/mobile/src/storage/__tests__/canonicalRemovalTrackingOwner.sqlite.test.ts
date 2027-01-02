import type { DB } from '../officialDatabaseClient';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { freshSecureDatabaseOpenFixture } from '../testSupport/secureDatabaseOpenFixture';
import { oldQuestion } from '../../agent/visitQuestions/testSupport/persistenceFixtures';

// The fixture loads storage in a fresh module registry; keep that instance.
let mockLog: typeof import('../visitQuestionRemovalLog');
jest.mock('../visitQuestionRemovalLog', () => {
  mockLog = jest.requireActual('../visitQuestionRemovalLog');
  return mockLog;
});

/** The native startup registers the connection for removal tracking before
 * it is published (under the startup epoch) and hands it to the repository
 * owner on publication: the epoch ends on background, the owner does not. */
test.each([
  ['current', true],
  ['ended', false],
])(
  'a published repository delivers later question removals when the startup epoch has %s',
  async (_, epochCurrent) => {
    const { storage, openNative } = freshSecureDatabaseOpenFixture();
    const sql = openSqliteTestDatabase(':memory:');
    const transactionWithSettlement: NativeSettledTransaction = async (
      operation,
      observe,
    ) => {
      await sql.database.transaction(tx =>
        operation({
          ...tx,
          async execute(query, params) {
            const result = await tx.execute(query, params);
            // The Node SQLite driver reports the write count for RETURNING;
            // the stock driver returns the receipt row itself.
            return query.includes('RETURNING 1 AS advanced') &&
              result.rowsAffected === 1
              ? { ...result, rows: [{ advanced: 1 }] }
              : result;
          },
        }),
      );
      observe('committed');
    };
    let startupCurrent = true;
    openNative.mockResolvedValue({
      connection: {
        ...sql.database,
        selectOwnedTransactions: jest.fn(),
        closeOwnedPhysical: jest.fn(async () => sql.close()),
        transactionWithSettlement,
      } as unknown as DB,
      isCurrent: () => startupCurrent,
      publish: jest.fn(() => true),
      releaseAfterClose: jest.fn(() => false),
    });
    const notices: (string[] | undefined)[] = [];
    let stop = () => {};
    try {
      const repository = await storage.openLocalStorage();
      stop = mockLog.subscribeVisitQuestionRemovals(ids =>
        notices.push(ids && [...ids]),
      );
      const id = 'synthetic-selected-question';
      await repository.put('visit_question', oldQuestion(id) as never);
      startupCurrent = epochCurrent;
      expect(await storage.openLocalStorage()).toBe(repository);
      await repository.delete('visit_question', id);
      await mockLog.drainVisitQuestionRemovals();
      await mockLog.drainVisitQuestionRemovals();
      expect(notices).toEqual([[id]]);
    } finally {
      stop();
      sql.close();
    }
  },
);

test('the native protected repository drains committed removals only after adoption', async () => {
  const { storage, open, openNative } = freshSecureDatabaseOpenFixture();
  const sql = openSqliteTestDatabase(':memory:');
  const notices: (string[] | undefined)[] = [];
  let drainingBeforeAdoption = false;
  let removalReads = 0;
  const stop = mockLog.subscribeVisitQuestionRemovals(ids =>
    notices.push(ids && [...ids]),
  );
  const transactionWithSettlement: NativeSettledTransaction = async (
    operation,
    observe,
  ) => {
    await sql.database.transaction(operation);
    observe('committed');
  };
  let closed = false;
  const publish = jest.fn(() => !closed);
  const connection = {
    ...sql.database,
    async execute(
      query: string,
      params?: Parameters<typeof sql.database.execute>[1],
    ) {
      if (query.startsWith('SELECT seq, id FROM visit_question_removals')) {
        removalReads++;
      }
      if (
        query.startsWith(
          'CREATE TEMP TABLE IF NOT EXISTS orot_memory_only_temp_store_witness',
        )
      ) {
        drainingBeforeAdoption = true;
        expect(publish).not.toHaveBeenCalled();
        await mockLog.drainVisitQuestionRemovals();
        expect(removalReads).toBe(0);
      }
      return sql.database.execute(query, params);
    },
    selectOwnedTransactions: jest.fn(),
    closeOwnedPhysical: jest.fn(async () => {
      if (!closed) sql.close();
      closed = true;
    }),
    transactionWithSettlement,
  } as unknown as DB;
  openNative.mockResolvedValue({
    connection,
    isCurrent: () => !closed,
    publish,
    releaseAfterClose: () => closed,
  });
  try {
    const repository = await storage.openLocalStorage();
    expect(open).not.toHaveBeenCalled();
    expect(openNative).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(drainingBeforeAdoption).toBe(true);
    expect(storage.isCurrentLocalRecordRepository(repository)).toBe(true);

    const id = 'synthetic-native-owner-question';
    await repository.put('visit_question', oldQuestion(id) as never);
    await repository.delete('visit_question', id);
    await mockLog.drainVisitQuestionRemovals();
    expect(removalReads).toBeGreaterThan(0);
    expect(notices).toEqual([[id]]);
  } finally {
    stop();
    if (!closed) sql.close();
  }
});

/** The exact owner can retire while a successful SQLite result is suspended. */
test('an unadopted or retired owner cannot publish a held Visit deletion', async () => {
  freshSecureDatabaseOpenFixture();
  const original = openSqliteTestDatabase(':memory:');
  const unmatched = openSqliteTestDatabase(':memory:');
  let current = false;
  let began!: () => void;
  let resume!: () => void;
  const waiting = new Promise<void>(resolve => {
    began = resolve;
  });
  const release = new Promise<void>(resolve => {
    resume = resolve;
  });
  let hold = false;
  const observed: (string[] | undefined)[] = [];
  const stop = mockLog.subscribeVisitQuestionRemovals(ids =>
    observed.push(ids && [...ids]),
  );
  try {
    for (const f of [original, unmatched])
      await f.database.execute(
        'CREATE TABLE visit_questions (id TEXT PRIMARY KEY)',
      );
    const owner = {
      ...original.database,
      async execute(
        sql: string,
        params?: Parameters<typeof original.database.execute>[1],
      ) {
        const result = await original.database.execute(sql, params);
        if (
          hold &&
          sql.startsWith('SELECT seq, id FROM visit_question_removals')
        ) {
          began();
          await release;
        }
        return result;
      },
    };
    const untrack = await mockLog.trackVisitQuestionRemovals(
      owner,
      () => current,
      () => current,
    );
    try {
      await unmatched.database.execute(
        "INSERT INTO visit_questions VALUES ('foreign')",
      );
      await unmatched.database.execute('DELETE FROM visit_questions');
      await original.database.execute(
        "INSERT INTO visit_questions VALUES ('rollback')",
      );
      await original.database.execute('BEGIN');
      await original.database.execute('DELETE FROM visit_questions');
      await original.database.execute('ROLLBACK');
      await mockLog.drainVisitQuestionRemovals();
      current = true;
      await mockLog.drainVisitQuestionRemovals();
      expect(observed).toEqual([]);
      await original.database.execute('DELETE FROM visit_questions');
      hold = true;
      const pending = mockLog.drainVisitQuestionRemovals();
      await waiting;
      current = false;
      resume();
      await pending;
      expect(observed).toEqual([]);
    } finally {
      untrack();
    }
  } finally {
    resume();
    stop();
    original.close();
    unmatched.close();
  }
});
