import type { SqlExecutor } from '@orot/storage';

export type RecentCatalogIndex = Readonly<{
  table: string;
  fill: string;
  source: string;
  columns: string;
  definition: string;
  /** SELECT from canonical owner, before its bounded ID predicate. */
  projection: string;
  id: string;
  order?: string;
  sources: readonly {
    table: string;
    id: string;
    triggerKey?: string;
    /** The exact related IDs become unavailable on an insert. */
    denyOnInsert?: boolean;
    /** Refresh a bounded eligibility field without re-decoding the source body. */
    updateCached?: {
      field: string;
      expression: string;
      newExpression?: string;
      denyOnInsert?: boolean;
    };
    updateWhen?: string;
    target?: {
      column: string;
      source: string;
      relatedIds?: (record: string, row: 'NEW' | 'OLD') => string;
    };
  }[];
}>;

function declareTriggers(index: RecentCatalogIndex) {
  const { table, columns, projection, id, source, sources } = index;
  return sources.flatMap((owner) =>
    (['INSERT', 'UPDATE', 'DELETE'] as const).map((operation) => {
      const name = `${table}_${owner.table}${owner.triggerKey ? '_' + owner.triggerKey : ''}_${operation.toLowerCase()}`;
      const selector = (row: 'NEW' | 'OLD') => `${row}.${owner.id}`;
      const match = owner.target ?? { column: 'id', source: id };
      const targetPredicate = (column: string, row: 'NEW' | 'OLD') => {
        const value = selector(row);
        const related = owner.target?.relatedIds?.(value, row);
        return related ? `${column} IN (${related})` : `${column}=${value}`;
      };
      const refresh = (row: 'NEW' | 'OLD') =>
        `DELETE FROM ${table} WHERE ${targetPredicate(match.column, row)};
         INSERT OR REPLACE INTO ${table} (${columns}) ${projection} AND ${targetPredicate(match.source, row)};`;
      const baseOwner = owner.table === source && !owner.triggerKey;
      const remove = `DELETE FROM ${table} WHERE ${targetPredicate(match.column, 'OLD')};`;
      const compact = owner.updateCached;
      const updateCached = (
        row: 'NEW' | 'OLD',
        distinct = false,
        deny = false,
      ) =>
        `UPDATE ${table} SET ${compact!.field}=${deny ? '0' : row === 'NEW' ? (compact!.newExpression ?? compact!.expression) : compact!.expression}
         WHERE ${targetPredicate(match.column, row)}${distinct ? ' AND OLD.' + owner.id + ' IS NOT NEW.' + owner.id : ''};`;
      const body = compact
        ? operation === 'INSERT'
          ? updateCached('NEW', false, compact.denyOnInsert)
          : operation === 'UPDATE'
            ? updateCached('OLD', true) + updateCached('NEW')
            : updateCached('OLD')
        : operation === 'INSERT'
          ? owner.denyOnInsert
            ? `DELETE FROM ${table} WHERE ${targetPredicate(match.column, 'NEW')};`
            : refresh('NEW')
          : operation === 'UPDATE'
            ? remove + (baseOwner ? '' : refresh('OLD')) + refresh('NEW')
            : remove + (baseOwner ? '' : refresh('OLD'));
      return {
        name,
        sql: `CREATE TRIGGER IF NOT EXISTS ${name} AFTER ${operation} ON ${owner.table}${operation === 'UPDATE' && owner.updateWhen ? ' WHEN ' + owner.updateWhen : ''} BEGIN ${body} END`,
      };
    }),
  );
}

export function recentCatalogTriggerNames(index: RecentCatalogIndex) {
  return declareTriggers(index).map((trigger) => trigger.name);
}

/** Empty schema is created on the canonical startup owner, before tap cookie
 * capture. Only protected post-adoption maintenance may classify old bodies. */
export async function installRecentCatalogIndex(
  tx: SqlExecutor,
  index: RecentCatalogIndex,
) {
  const { table, fill, definition } = index;
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${table} (${definition}) WITHOUT ROWID`,
  );
  await tx.execute(
    `CREATE INDEX IF NOT EXISTS ${table}_order ON ${table} (${index.order ?? 'rank DESC,id COLLATE BINARY DESC'})`,
  );
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${fill} (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), after_id TEXT,
    ready INTEGER NOT NULL CHECK(ready IN (0,1))
  )`);
  const triggers = declareTriggers(index);
  const present = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (SELECT value FROM json_each(?))",
    [JSON.stringify(triggers.map((item) => item.name))],
  );
  if (present.rows.length !== triggers.length) {
    // An incomplete writer set cannot attest old cached rows. The default
    // install has an empty table; this also safely rebuilds a restored copy.
    await tx.execute(`DELETE FROM ${table}`);
    await tx.execute(`DELETE FROM ${fill}`);
  }
  for (const { sql } of triggers) await tx.execute(sql);
  await tx.execute(`INSERT OR IGNORE INTO ${fill} (singleton,ready)
    SELECT 1,NOT EXISTS(SELECT 1 FROM ${index.source} LIMIT 1)`);
}

/** The frontier is a key, not a mutable row ID. Racing source insert/edit/delete
 * already updates metadata atomically and cannot be resurrected by this fill. */
export async function advanceRecentCatalogIndex(
  tx: SqlExecutor,
  index: RecentCatalogIndex,
  current: () => boolean,
) {
  const { source, table, fill, columns, projection, id } = index;
  const check = () => {
    if (!current()) throw new Error('Recent catalog index owner changed.');
  };
  check();
  const state = (
    await tx.execute(`SELECT after_id,ready FROM ${fill} WHERE singleton=1`)
  ).rows[0];
  if (state?.ready === 1) return true;
  const after = state?.after_id;
  if (after !== null && typeof after !== 'string')
    throw new Error('Recent catalog index frontier is invalid.');
  const width = 64;
  const { rows } = await tx.execute(
    `SELECT id FROM ${source} ${after === null ? '' : 'WHERE id COLLATE BINARY > ?'}
      ORDER BY id COLLATE BINARY LIMIT ?`,
    after === null ? [width] : [after, width],
  );
  check();
  const ids = rows.map((row) => {
    if (typeof row.id !== 'string')
      throw new Error('Recent catalog index ID is invalid.');
    return row.id;
  });
  if (ids.length)
    await tx.execute(
      `INSERT OR REPLACE INTO ${table} (${columns}) ${projection}
        AND ${id} IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids)],
    );
  check();
  const ready = ids.length < width;
  await tx.execute(`UPDATE ${fill} SET after_id=?,ready=? WHERE singleton=1`, [
    ids.at(-1) ?? after,
    ready ? 1 : 0,
  ]);
  check();
  return ready;
}
