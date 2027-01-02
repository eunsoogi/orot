import type { SqlExecutor } from '@orot/storage';
import { meta, scopes, sameCounter } from './scopedMutationControl';

export const virtualDefinition = (name: string) =>
  `CREATE VIRTUAL TABLE ${name} USING fts5(chunk_id UNINDEXED, body, tokenize = 'unicode61')`;

export async function accounting(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    `SELECT total_changes() AS local, schema_version AS schema, data_version AS data, accounted
      FROM pragma_schema_version CROSS JOIN pragma_data_version CROSS JOIN temp.${meta}
      WHERE EXISTS(SELECT 1 FROM temp.${scopes})`,
  );
  const row = rows[0];
  if (!row || rows.length !== 1) return;
  const { local, accounted, schema, data } = row;
  if (
    !sameCounter(local) ||
    !sameCounter(accounted) ||
    !sameCounter(schema) ||
    !sameCounter(data)
  )
    return;
  return { local, accounted, schema, data };
}
export async function catalog(tx: SqlExecutor, table: string) {
  const { rows } = await tx.execute(
    'SELECT name,type,tbl_name,sql FROM sqlite_temp_master WHERE name=? OR name GLOB ? OR tbl_name=? OR tbl_name GLOB ? ORDER BY name,type',
    [table, table + '_*', table, table + '_*'],
  );
  return rows;
}
export function exactTopology(
  rows: Awaited<ReturnType<typeof catalog>>,
  table: string,
) {
  const expected = new Set([
    table,
    ...['data', 'idx', 'content', 'docsize', 'config'].map(
      suffix => table + '_' + suffix,
    ),
  ]);
  return (
    rows.length === expected.size &&
    rows.every(
      row =>
        typeof row.name === 'string' &&
        expected.delete(row.name) &&
        row.type === 'table' &&
        row.tbl_name === row.name &&
        typeof row.sql === 'string' &&
        (row.name === table
          ? row.sql === virtualDefinition(table)
          : row.sql.startsWith('CREATE TABLE ')),
    )
  );
}
export const sameCatalog = (
  a: Awaited<ReturnType<typeof catalog>>,
  b: Awaited<ReturnType<typeof catalog>>,
) => JSON.stringify(a) === JSON.stringify(b);

export type FtsAccounting = NonNullable<Awaited<ReturnType<typeof accounting>>>;
export type FtsCatalog = Awaited<ReturnType<typeof catalog>>;
export function sameMainAndAccounting(a: FtsAccounting, b: FtsAccounting) {
  return (
    a.accounted === b.accounted && a.schema === b.schema && a.data === b.data
  );
}
