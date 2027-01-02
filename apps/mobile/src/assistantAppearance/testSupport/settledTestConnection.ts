import type { DB } from '../../storage/officialDatabaseClient';
import type { SqlDatabase } from '@orot/storage';
import type { NativeSettledTransaction } from '../../storage/nativeTransactionSettlement';

/** A real SQLite test database shaped like the native factory's connection:
 * owned closure, settled transactions and the advance receipt row. */
export function settledTestConnection(database: SqlDatabase): DB {
  return {
    ...database,
    closeOwnedPhysical: jest.fn(async () => {}),
    selectOwnedTransactions() {},
    async transactionWithSettlement(
      operation: Parameters<NativeSettledTransaction>[0],
      observe: Parameters<NativeSettledTransaction>[1],
    ) {
      try {
        await database.transaction(tx =>
          operation({
            ...tx,
            async execute(query, params) {
              const result = await tx.execute(query, params);
              if (
                query.includes('RETURNING 1 AS advanced') &&
                result.rowsAffected === 1
              )
                return { ...result, rows: [{ advanced: 1 }] };
              return result;
            },
          }),
        );
      } catch (error) {
        // Without a receipt every later protected read would be refused.
        observe('rolled_back');
        throw error;
      }
      observe('committed');
    },
  } as unknown as DB;
}
