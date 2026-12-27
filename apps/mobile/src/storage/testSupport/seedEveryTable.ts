import type { SqlDatabase, SqlValue } from '@orot/storage';

/** Text every seeded row carries, so a byte search finds any row left behind. */
export const seededText = 'SyntheticSeededContent';

type Column = {
  readonly name: string;
  readonly type: string;
  readonly hidden: number;
};

const quoted = (name: string) => `"${name}"`;

export async function mainTables(database: SqlDatabase) {
  const { rows } = await database.execute(
    "SELECT name, sql FROM main.sqlite_master WHERE type = 'table' ORDER BY rowid",
  );
  return rows.map(row => ({ name: String(row.name), sql: String(row.sql) }));
}

/** Puts one synthetic row in every ordinary table that has none, whatever its
 * constraints, so a table can only stay full if the sweep leaves it. Values
 * are valid JSON because several indexes read inside JSON columns. */
export async function seedEveryTable(database: SqlDatabase) {
  const { rows: triggers } = await database.execute(
    "SELECT name, sql FROM main.sqlite_master WHERE type = 'trigger' ORDER BY rowid",
  );
  await database.execute('PRAGMA foreign_keys = OFF');
  await database.execute('PRAGMA ignore_check_constraints = ON');
  for (const { name } of triggers)
    await database.execute(`DROP TRIGGER ${quoted(String(name))}`);
  const seeded: string[] = [];
  for (const { name } of await mainTables(database)) {
    if (name.startsWith('sqlite_')) continue;
    const table = quoted(name);
    const present = await database.execute(`SELECT 1 FROM ${table} LIMIT 1`);
    if (present.rows.length) continue;
    const { rows } = await database.execute(`PRAGMA table_xinfo(${table})`);
    const columns = (rows as unknown as Column[]).filter(
      column => column.hidden === 0,
    );
    const values = columns.map((column): SqlValue =>
      /INT/i.test(column.type)
        ? 1
        : JSON.stringify(`${seededText} ${name} ${column.name}`),
    );
    await database.execute(
      `INSERT INTO ${table} (${columns.map(column => quoted(column.name)).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      values,
    );
    seeded.push(name);
  }
  for (const { sql } of triggers) await database.execute(String(sql));
  await database.execute('PRAGMA ignore_check_constraints = OFF');
  await database.execute('PRAGMA foreign_keys = ON');
  return seeded;
}
