import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';

/** Text every seeded row carries, so a byte search finds any row left behind. */
export const seededText = 'SyntheticSeededContent';

type Column = {
  readonly name: string;
  readonly type: string;
  readonly hidden: number;
};

const quoted = (name: string) => `"${name}"`;

export async function mainTables(database: SqlExecutor) {
  const { rows } = await database.execute(
    "SELECT name, sql FROM main.sqlite_master WHERE type = 'table' ORDER BY rowid",
  );
  return rows.map(row => ({ name: String(row.name), sql: String(row.sql) }));
}

/** Puts one synthetic row in every ordinary table that has none, whatever its
 * constraints, so a table can only stay full if the sweep leaves it. Values
 * are valid JSON because several indexes read inside JSON columns.
 *
 * Everything is one commit. There are over two thousand statements, and on a
 * file each separate commit would wait for the disk. */
export async function seedEveryTable(database: SqlDatabase) {
  const seeded: string[] = [];
  // SQLite ignores a change of `foreign_keys` inside a transaction.
  await database.execute('PRAGMA foreign_keys = OFF');
  await database.execute('PRAGMA ignore_check_constraints = ON');
  await database.transaction(async transaction => {
    const { rows: triggers } = await transaction.execute(
      "SELECT name, sql FROM main.sqlite_master WHERE type = 'trigger' ORDER BY rowid",
    );
    for (const { name } of triggers)
      await transaction.execute(`DROP TRIGGER ${quoted(String(name))}`);
    for (const { name } of await mainTables(transaction)) {
      if (name.startsWith('sqlite_')) continue;
      const table = quoted(name);
      const present = await transaction.execute(
        `SELECT 1 FROM ${table} LIMIT 1`,
      );
      if (present.rows.length) continue;
      const { rows } = await transaction.execute(
        `PRAGMA table_xinfo(${table})`,
      );
      const columns = (rows as unknown as Column[]).filter(
        column => column.hidden === 0,
      );
      const values = columns.map((column): SqlValue =>
        /INT/i.test(column.type)
          ? 1
          : JSON.stringify(`${seededText} ${name} ${column.name}`),
      );
      await transaction.execute(
        `INSERT INTO ${table} (${columns.map(column => quoted(column.name)).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        values,
      );
      seeded.push(name);
    }
    for (const { sql } of triggers) await transaction.execute(String(sql));
  });
  await database.execute('PRAGMA ignore_check_constraints = OFF');
  await database.execute('PRAGMA foreign_keys = ON');
  return seeded;
}
