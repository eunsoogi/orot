import type { DB } from '@op-engineering/op-sqlite';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { NativeSettledTransaction } from '../../storage/nativeTransactionSettlement';
import {
  freshSecureDatabaseOpenFixture,
  secureDatabaseOpenFixture,
} from '../../storage/testSupport/secureDatabaseOpenFixture';

type OpenFixture = {
  storage: ReturnType<typeof secureDatabaseOpenFixture>['storage'];
  statements: string[];
};

/** Reuse the actual secure startup over independently opened SQLite handles. */
export async function withClearOpening(
  filename: string,
  run: (opened: OpenFixture) => Promise<void>,
  fresh = false,
  fault?: (query: string, params?: readonly unknown[]) => boolean | 'after',
) {
  const { storage, open, openNative } = fresh
    ? freshSecureDatabaseOpenFixture()
    : secureDatabaseOpenFixture();
  const connections: ReturnType<typeof openSqliteTestDatabase>[] = [];
  const statements: string[] = [];
  openNative.mockResolvedValue(undefined);
  open.mockImplementation(() => {
    const sql = openSqliteTestDatabase(filename);
    connections.push(sql);
    let closed = false;
    const transactionWithSettlement: NativeSettledTransaction = async (
      operation,
      observe,
    ) => {
      await sql.database.transaction(operation);
      observe('committed');
    };
    return {
      ...sql.database,
      execute: (query: string, params?: never[]) => {
        statements.push(query);
        const failure = fault?.(query, params);
        if (failure === true)
          return Promise.reject(new Error('Synthetic note failure.'));
        const result = sql.database.execute(query, params);
        if (failure === 'after')
          return result.then(() => {
            throw new Error('Synthetic note failure.');
          });
        return result;
      },
      selectOwnedTransactions: jest.fn(),
      closeOwnedPhysical: async () => {
        if (!closed) await sql.close();
        closed = true;
      },
      transactionWithSettlement,
    } as unknown as DB;
  });

  try {
    await run({ storage, statements });
  } finally {
    for (const { close } of connections)
      await Promise.resolve()
        .then(close)
        .catch(() => undefined);
  }
}
