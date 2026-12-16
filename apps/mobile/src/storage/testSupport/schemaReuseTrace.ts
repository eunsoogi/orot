import type { SqlDatabase, SqlExecutor } from '@orot/storage';

/** Trace one connection, including SQL executed inside its transactions.
 * `calls` keeps the bindings too, so a test can replay or plan the same statement. */
export function recording(database: SqlDatabase) {
  const statements: string[] = [];
  const calls: { sql: string; parameters: unknown[] }[] = [];
  let transactions = 0;
  const wrap = (executor: SqlExecutor): SqlExecutor => ({
    ...executor,
    execute: (sql, parameters) => {
      statements.push(sql);
      calls.push({ sql, parameters: [...(parameters ?? [])] });
      return executor.execute(sql, parameters);
    },
  });
  const facade: SqlDatabase = {
    ...database,
    ...wrap(database),
    transaction: operation => {
      transactions++;
      return database.transaction(tx => operation({ ...tx, ...wrap(tx) }));
    },
  };
  return {
    facade,
    calls,
    take() {
      const taken = { statements: statements.splice(0), transactions };
      transactions = 0;
      return taken;
    },
  };
}

export async function triggerNames(database: SqlDatabase) {
  return (
    await database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
    )
  ).rows.map(row => String(row.name));
}
