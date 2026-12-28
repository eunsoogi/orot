import type { SqlExecutor } from './sql';

export interface TableRebuild {
  readonly table: string;
  /** Column definitions and constraints of the new shape. */
  readonly definition: string;
  /** Every stored column, copied unchanged. The first is the unique id. */
  readonly columns: readonly string[];
}

/**
 * Gives tables a new shape inside the caller's transaction, which SQLite cannot do in place.
 * Rows are copied and compared before the old table is dropped, so a copy that lost or changed
 * anything throws and the whole upgrade rolls back. Every trigger is removed first, because
 * renaming a table validates triggers on other tables too, and is then restored from its own
 * stored SQL together with the indexes. `retiredTriggers` are the ones left out on purpose.
 */
export async function rebuildTables(
  transaction: SqlExecutor,
  rebuilds: readonly TableRebuild[],
  suffix: string,
  retiredTriggers: readonly string[] = [],
): Promise<void> {
  const names = JSON.stringify(rebuilds.map(({ table }) => table));
  const schema = await transaction.execute(
    "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND (type = 'trigger' OR (type = 'index' AND tbl_name IN (SELECT value FROM json_each(?)))) ORDER BY type, name",
    [names],
  );
  for (const row of schema.rows) {
    if (row.type === 'trigger' && typeof row.name === 'string')
      await transaction.execute('DROP TRIGGER "' + row.name.replace(/"/g, '""') + '"');
  }
  for (const { table, definition, columns } of rebuilds) {
    const replacement = table + suffix;
    const list = columns.join(', ');
    await transaction.execute(`CREATE TABLE ${replacement} (${definition})`);
    await transaction.execute(
      `INSERT INTO ${replacement} (${list}) SELECT ${list} FROM ${table} ORDER BY rowid`,
    );
    await assertSameRows(transaction, table, replacement, columns);
    await transaction.execute(`DROP TABLE ${table}`);
    await transaction.execute(`ALTER TABLE ${replacement} RENAME TO ${table}`);
  }
  for (const row of schema.rows) {
    if (row.type === 'trigger' && retiredTriggers.includes(String(row.name))) continue;
    if (typeof row.sql !== 'string') throw new Error('Invalid database schema definition.');
    await transaction.execute(row.sql);
  }
}

/**
 * Ids are unique, so equal counts and an identical row for every id mean nothing was lost.
 * Matching by id keeps large tables out of memory, unlike a set comparison.
 */
async function assertSameRows(
  transaction: SqlExecutor,
  table: string,
  replacement: string,
  columns: readonly string[],
) {
  const same = columns.map((column) => `copy.${column} IS stored.${column}`).join(' AND ');
  const { rows } = await transaction.execute(
    `SELECT (SELECT count(*) FROM ${table}) = (SELECT count(*) FROM ${replacement}) AS same_count, ` +
      `EXISTS (SELECT 1 FROM ${table} stored WHERE NOT EXISTS (SELECT 1 FROM ${replacement} copy WHERE ${same})) AS changed`,
  );
  if (Number(rows[0]?.same_count) !== 1 || Number(rows[0]?.changed) !== 0)
    throw new Error('Rebuilt table rows do not match the stored rows.');
}
