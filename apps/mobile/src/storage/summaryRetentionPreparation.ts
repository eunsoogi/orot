import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';

type Preparation = Promise<number | undefined>;
const prepared = new WeakMap<object, Preparation>();

/** The schema cookie is read-only. Capture it inside the exact transaction
 * that finished installing the retention guards; never certify a later one. */
export async function readSummarySchemaCookie(database: SqlExecutor) {
  const row = (await database.execute('PRAGMA schema_version')).rows;
  const value = row[0]?.schema_version;
  return row.length === 1 &&
    typeof value === 'number' &&
    Number.isSafeInteger(value)
    ? value
    : undefined;
}

export function summaryRetentionPreparation(
  database: SqlDatabase,
  install: (captureCookie: boolean) => Preparation,
) {
  const owner = protectedDatabaseOwnerIdentity(database);
  let local: Preparation | undefined;
  return async () => {
    // Adapters without a positive protected owner retain their prior instance-local setup.
    if (!owner) {
      await (local ??= install(false).catch(error => {
        local = undefined;
        throw error;
      }));
      return;
    }
    for (;;) {
      const existing = prepared.get(owner);
      if (existing) {
        const installed = await existing;
        if (prepared.get(owner) !== existing) continue;
        if (installed !== undefined) {
          const observed = await readSummarySchemaCookie(database);
          if (prepared.get(owner) !== existing) continue;
          if (observed === installed) return;
        }
      }
      const installation = install(true);
      prepared.set(owner, installation);
      try {
        await installation;
      } catch (error) {
        if (prepared.get(owner) === installation) prepared.delete(owner);
        throw error;
      }
      return;
    }
  };
}
