import type { SqlExecutor } from '@orot/storage';

type Row = Record<string, unknown>;

/** Look up rows for each of `keys` with one statement for all of them, sent
 * when the first is asked for. A check that runs once per listed item then
 * costs the same number of statements for any number of items.
 *
 * `query` binds the keys as one JSON array and names them in the column `key`.
 * Without a query (the table does not exist here) no key has a row. Use the
 * look-up only within the transaction that made it, and only for tables that
 * nothing writes in between. */
export function rowsByKey(
  sql: SqlExecutor,
  keys: Iterable<string>,
  query: string | (() => Promise<string | undefined>),
) {
  const wanted = [...new Set(keys)];
  let read: Promise<ReadonlyMap<unknown, readonly Row[]>> | undefined;
  const readAll = async () => {
    const found = new Map<unknown, Row[]>();
    const statement = typeof query === 'string' ? query : await query();
    if (statement === undefined) return found;
    const { rows } = await sql.execute(statement, [JSON.stringify(wanted)]);
    // With a single key, every row is of that key.
    if (wanted.length === 1) return found.set(wanted[0], rows);
    for (const row of rows) {
      const known = found.get(row.key);
      if (known) known.push(row);
      else found.set(row.key, [row]);
    }
    return found;
  };
  return async (key: string): Promise<readonly Row[]> =>
    (await (read ??= readAll())).get(key) ?? [];
}

/** SQL for the keys that `rowsByKey` binds. */
export const wantedKeys = 'SELECT value FROM json_each(?1)';
