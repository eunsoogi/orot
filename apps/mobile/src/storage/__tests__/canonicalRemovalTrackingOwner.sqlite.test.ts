import type { DB } from '@op-engineering/op-sqlite';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { freshSecureDatabaseOpenFixture } from '../__fixtures__/secureDatabaseOpenFixture';
import { oldQuestion } from '../../agent/visitQuestions/testing/persistenceFixtures';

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
