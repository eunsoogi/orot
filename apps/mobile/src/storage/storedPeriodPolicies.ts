import type { SqlExecutor } from '@orot/storage';
import { rowsByKey, wantedKeys } from './rowsByKey';
import { hasTable } from './schemaInstalled';

/** The stored period policy of saved results: whether an earlier check found
 * it current or quarantined, or undefined when none was stored. */
export function periodPolicies(
  sql: SqlExecutor,
  table: 'summary_period_policy' | 'research_period_policy',
  owner: 'summary_id' | 'artifact_id',
  ids: Iterable<string>,
) {
  // Only an integer column needs the bound text as a number.
  const wanted =
    owner === 'artifact_id'
      ? 'SELECT CAST(value AS INTEGER) FROM json_each(?1)'
      : wantedKeys;
  const rows = rowsByKey(sql, ids, async () =>
    (await hasTable(sql, table))
      ? `SELECT CAST(${owner} AS TEXT) AS key, status FROM ${table} WHERE ${owner} IN (${wanted})`
      : undefined,
  );
  return async (id: string) => (await rows(id))[0]?.status;
}
