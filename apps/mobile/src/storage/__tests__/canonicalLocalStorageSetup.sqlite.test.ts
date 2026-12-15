import {
  prepareBorrowedDatabase,
  withMigratedDatabase,
} from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

async function hasVisitPeriods(database: SqlDatabase) {
  const result = await database.execute(
    "SELECT name FROM sqlite_master WHERE name = 'visit_question_periods'",
  );
  return result.rows.length === 1;
}

test('finishes canonical app setup only for the exact migrated facade', async () => {
  const first = openSqliteTestDatabase(':memory:');
  const second = openSqliteTestDatabase(':memory:');
  try {
    await prepareBorrowedDatabase(first.database);
    await prepareBorrowedDatabase(second.database);
    const records = createRecordRepository(first.database);
    await expect(
      completeCanonicalLocalStorageSetup(second.database, records, () => true),
    ).rejects.toThrow('different owner');
    expect(await hasVisitPeriods(second.database)).toBe(false);

    await expect(
      completeCanonicalLocalStorageSetup(first.database, records, () => true),
    ).resolves.toBeDefined();
    expect(await hasVisitPeriods(first.database)).toBe(true);
  } finally {
    first.close();
    second.close();
  }
});

test('rolls back held Visit setup if the original owner retires before commit', async () => {
  await withMigratedDatabase(async ({ database }) => {
    let current = true;
    const exact: SqlDatabase = {
      execute: database.execute,
      transaction: operation =>
        database.transaction(transaction =>
          operation({
            ...transaction,
            async execute(sql, params) {
              const result = await transaction.execute(sql, params);
              if (
                sql.includes(
                  'CREATE TABLE IF NOT EXISTS visit_question_periods',
                )
              )
                current = false;
              return result;
            },
          }),
        ),
    };
    const records = createRecordRepository(exact);
    await expect(
      completeCanonicalLocalStorageSetup(exact, records, () => current),
    ).rejects.toThrow('owner retired');
    expect(await hasVisitPeriods(database)).toBe(false);
  });
});
