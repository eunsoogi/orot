import type { SqlExecutor } from '@orot/storage';
import { readSchemaVersion } from './schemaCatalogCache';

let added:
  | { readonly name: string; readonly before: number; readonly after: number }
  | undefined;

/** Create the index `name` in `tx`. A listed report is opened only under the schema
 * number of its listing, because a later schema can lack a guard. An index is
 * no guard, so the numbers around this one statement count as the same. */
export async function addIndexToSchema(
  tx: SqlExecutor,
  name: string,
  sql: string,
) {
  const before = await readSchemaVersion(tx);
  await tx.execute(sql);
  const after = await readSchemaVersion(tx);
  added =
    before !== undefined && after === before + 1
      ? { name, before, after }
      : undefined;
  // A creation that is rolled back frees its number for another change.
  return () => {
    added = undefined;
  };
}

/** Whether the guards that `listed` certified are the ones that `tx` has `now`.
 * Another database can reach the same numbers, but not with this index. */
export async function sameSchemaCookie(
  tx: SqlExecutor,
  listed: number | undefined,
  now: number | undefined,
) {
  if (listed === now) return true;
  if (!added || listed !== added.before || now !== added.after) return false;
  const { rows } = await tx.execute(
    "SELECT 1 FROM main.sqlite_master WHERE type = 'index' AND name = ?",
    [added.name],
  );
  return rows.length === 1;
}
