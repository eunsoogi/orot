import type { SqlExecutor } from '@orot/storage';

/** Only canonical ordinary main tables and binary conflict keys are positive.
 * The native worker authorizer admits table_info/index_info, not index_list.
 * A different collation or implicit replacement can hide a relevant DELETE. */
export async function canonicalMutationTable(tx: SqlExecutor, table: string) {
  const { rows } = await tx.execute(
    "SELECT name,type,sql FROM main.sqlite_master WHERE tbl_name=? AND type IN ('table','index')",
    [table],
  );
  const tables = rows.filter(row => row.type === 'table');
  const sql = tables[0]?.sql;
  if (
    tables.length !== 1 ||
    typeof sql !== 'string' ||
    !/^CREATE TABLE\b/i.test(sql) ||
    /\b(?:COLLATE|REPLACE)\b/i.test(sql)
  )
    return;
  for (const index of rows.filter(row => row.type === 'index')) {
    if (index.sql === null) continue;
    if (
      typeof index.sql !== 'string' ||
      !/^CREATE (?:UNIQUE )?INDEX\b/i.test(index.sql) ||
      /\bREPLACE\b/i.test(index.sql)
    )
      return;
  }
  return { rows, sql };
}

export async function canonicalMutationKey(tx: SqlExecutor, table: string) {
  const catalog = await canonicalMutationTable(tx, table);
  if (!catalog) return;
  const { rows, sql } = catalog;
  const info = await tx.execute(
    "SELECT name,pk FROM pragma_table_info(?, 'main')",
    [table],
  );
  if (
    info.rows.some(
      row =>
        typeof row.name !== 'string' || /^(rowid|_rowid_|oid)$/i.test(row.name),
    )
  )
    return;
  const raw = info.rows
    .filter(row => typeof row.pk === 'number' && row.pk > 0)
    .sort((left, right) => Number(left.pk) - Number(right.pk));
  if (!raw.length) return;
  const columns: string[] = [];
  for (const row of raw) {
    if (
      row.pk !== columns.length + 1 ||
      typeof row.name !== 'string' ||
      !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.name)
    )
      return;
    columns.push(row.name);
  }
  for (const index of rows.filter(row => row.type === 'index')) {
    if (typeof index.sql === 'string' && /^CREATE INDEX\b/i.test(index.sql))
      continue;
    if (
      typeof index.name !== 'string' ||
      (typeof index.sql === 'string' &&
        /\b(?:COLLATE|REPLACE)\b/i.test(index.sql))
    )
      return;
    const key = await tx.execute(
      "SELECT name FROM pragma_index_info(?, 'main') ORDER BY seqno",
      [index.name],
    );
    if (
      key.rows.length !== columns.length ||
      !key.rows.every((row, i) => row.name === columns[i])
    )
      return;
  }
  // SQL is the canonical stored CREATE statement. A WITHOUT ROWID table may
  // also end in STRICT; unknown shapes are not treated as rowid-free.
  const withoutRowid =
    /\)\s*(?:STRICT\s*,\s*)?WITHOUT ROWID(?:\s*,\s*STRICT)?\s*$/i.test(sql);
  if (/\bWITHOUT\s+ROWID\b/i.test(sql) && !withoutRowid) return;
  return {
    columns: columns.map(column => '"' + column + '"'),
    rowid: !withoutRowid,
  };
}
