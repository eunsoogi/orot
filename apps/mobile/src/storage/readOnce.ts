import type { SqlDatabase, SqlExecutor } from '@orot/storage';

/** One read on the owning connection. */
export async function readOnce<T>(
  database: SqlDatabase,
  read: (tx: SqlExecutor) => Promise<T>,
) {
  let result!: T;
  await database.transaction(async tx => {
    result = await read(tx);
  });
  return result;
}
