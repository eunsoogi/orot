import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';

type Open = (path?: string) => { database: SqlDatabase; close(): void };

/** Set `statement` to see each statement that reaches SQLite, below the app's
 * own guard. A test can count the statements or make one of them fail. */
export const watchedStatements: { statement?: (sql: string) => void } = {};

const watched = <T extends SqlExecutor>(sql: T): T => ({
  ...sql,
  execute: async (query: string, parameters?: SqlValue[]) => {
    watchedStatements.statement?.(query);
    return sql.execute(query, parameters);
  },
});

/** For a jest.mock of the SQLite test database module. */
export function watchSqliteTestDatabase<
  T extends { openSqliteTestDatabase: Open },
>(actual: T) {
  return {
    ...actual,
    openSqliteTestDatabase(path?: string) {
      const opened = actual.openSqliteTestDatabase(path);
      const { database } = opened;
      return {
        ...opened,
        database: {
          ...watched(database),
          transaction: (work: Parameters<SqlDatabase['transaction']>[0]) =>
            database.transaction(tx => work(watched(tx))),
        },
      };
    },
  };
}
