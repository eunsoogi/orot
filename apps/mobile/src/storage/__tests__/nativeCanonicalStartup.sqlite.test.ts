import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import type { DB } from '@op-engineering/op-sqlite';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

import { freshSecureDatabaseOpenFixture } from '../__fixtures__/secureDatabaseOpenFixture';

test.each([true, false])(
  'stock existing-file startup never opens a second connection when native publication is %s',
  async accepted => {
    const { storage, open, openNative } = freshSecureDatabaseOpenFixture();
    const sql = openSqliteTestDatabase(':memory:');
    const selectOwnedTransactions = jest.fn();
    const closeOwnedPhysical = jest.fn(async () => sql.close());
    const transactionWithSettlement: NativeSettledTransaction = async (
      operation,
      observe,
    ) => {
      await sql.database.transaction(operation);
      observe('committed');
    };
    const connection = {
      ...sql.database,
      selectOwnedTransactions,
      closeOwnedPhysical,
      transactionWithSettlement,
    } as unknown as DB;
    let observedReady: Promise<unknown> | undefined;
    const publish = jest.fn(() => {
      observedReady = sql.database.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('source_records','visit_question_periods','symptom_summary_runs') ORDER BY name",
      );
      return accepted;
    });
    openNative.mockResolvedValue({
      connection,
      isCurrent: () => true,
      publish,
    });
    try {
      const first = storage.openLocalStorage();
      const second = storage.openLocalStorage();
      expect(first).toBe(second);
      if (accepted) {
        const repository = await first;
        expect(await second).toBe(repository);
        expect(closeOwnedPhysical).not.toHaveBeenCalled();
      } else {
        await expect(first).rejects.toThrow(
          'The native canonical database was not published.',
        );
        expect(closeOwnedPhysical).toHaveBeenCalledTimes(1);
      }
      await expect(observedReady).resolves.toMatchObject({
        rows: [
          { name: 'source_records' },
          { name: 'symptom_summary_runs' },
          { name: 'visit_question_periods' },
        ],
      });
      expect(open).not.toHaveBeenCalled();
      expect(openNative).toHaveBeenCalledTimes(1);
      expect(selectOwnedTransactions).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      if (closeOwnedPhysical.mock.calls.length === 0) sql.close();
    }
  },
);
