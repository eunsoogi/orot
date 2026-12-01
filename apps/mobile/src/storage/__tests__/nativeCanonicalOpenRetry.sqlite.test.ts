import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import type { DB } from '@op-engineering/op-sqlite';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

import { freshSecureDatabaseOpenFixture } from '../__fixtures__/secureDatabaseOpenFixture';

test('a native open rejected after the file check can retry after the original file returns', async () => {
  const { storage, open, openNative, fileState } =
    freshSecureDatabaseOpenFixture();
  const sql = openSqliteTestDatabase(':memory:');
  const closeOwnedPhysical = jest.fn(async () => sql.close());
  const connection = {
    ...sql.database,
    closeOwnedPhysical,
    selectOwnedTransactions() {},
    async transactionWithSettlement(
      operation: Parameters<NativeSettledTransaction>[0],
      observe: Parameters<NativeSettledTransaction>[1],
    ) {
      await sql.database.transaction(tx =>
        operation({
          ...tx,
          async execute(query, params) {
            const result = await tx.execute(query, params);
            // The fixture exposes RETURNING as a row count.
            if (
              query.includes('RETURNING 1 AS advanced') &&
              result.rowsAffected === 1
            )
              return { ...result, rows: [{ advanced: 1 }] };
            return result;
          },
        }),
      );
      observe('committed');
    },
  } as unknown as DB;
  const publish = jest.fn(() => true);
  openNative.mockImplementationOnce(async () => {
    // The native executor starts after the first file check.
    fileState.mockResolvedValue('missing');
    throw new Error('Canonical database open failed');
  });
  openNative.mockResolvedValueOnce({
    connection,
    isCurrent: () => true,
    publish,
    releaseAfterClose: () => false,
  });
  try {
    await expect(storage.openLocalStorage()).rejects.toMatchObject({
      code: 'EXISTING_DATABASE_FILE_MISSING',
    });
    expect(publish).not.toHaveBeenCalled();
    fileState.mockResolvedValue('present');
    await expect(storage.openLocalStorage()).resolves.toBeDefined();
    expect(openNative).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  } finally {
    if (closeOwnedPhysical.mock.calls.length === 0) sql.close();
  }
});
