import type { SqlDatabase, SqlValue } from '@orot/storage';
import { openSynchronousSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { reuseStatements } from '../../../test-support/reusedSqliteStatements';

type SqlFunction = (...values: SqlValue[]) => SqlValue;
type Registrar = {
  function(
    name: string,
    options: { deterministic: boolean; varargs: boolean },
    run: SqlFunction,
  ): void;
};

/** The conversation filters call one of these for every row they visit. */
const filterFunctions: Record<string, SqlFunction> = {
  // SQLite calls like(pattern, value); the readers here use prefix patterns.
  like: (pattern, value) =>
    Number(
      String(value)
        .toLowerCase()
        .startsWith(String(pattern).toLowerCase().replace(/%$/u, '')),
    ),
  trim: value => (value === null ? null : String(value).trim()),
  json_valid: value => {
    if (value === null) return null;
    try {
      JSON.parse(String(value));
      return 1;
    } catch {
      return 0;
    }
  },
};

/** Open a saved file and count the rows its reads evaluate, without timing
 * them. The count grows as soon as a read walks rows outside its page. */
export function countRowEvaluations(filename: string) {
  const handle = openSynchronousSqliteTestDatabase(filename);
  let evaluations = 0;
  for (const [name, run] of Object.entries(filterFunctions))
    (handle as unknown as Registrar).function(
      name,
      { deterministic: true, varargs: true },
      (...values) => {
        evaluations++;
        return run(...values);
      },
    );
  const prepare = reuseStatements(handle);
  const execute: SqlDatabase['execute'] = async (query, parameters = []) => {
    const statement = prepare(query);
    return /^\s*(SELECT|PRAGMA|EXPLAIN)\b/iu.test(query)
      ? { rows: statement.all(...parameters) }
      : {
          rows: [],
          rowsAffected: Number(statement.run(...parameters).changes),
        };
  };
  const end = (query: string) => () => {
    handle.exec(query);
    return { rows: [] };
  };
  // One reader at a time: every caller awaits its read before the next one.
  const database: SqlDatabase = {
    execute,
    async transaction(operation) {
      handle.exec('BEGIN');
      try {
        await operation({
          execute,
          commit: end('COMMIT'),
          rollback: end('ROLLBACK'),
        });
        handle.exec('COMMIT');
      } catch (error) {
        handle.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return {
    database,
    close: () => handle.close(),
    async during(read: () => Promise<unknown>) {
      evaluations = 0;
      await read();
      return evaluations;
    },
  };
}
