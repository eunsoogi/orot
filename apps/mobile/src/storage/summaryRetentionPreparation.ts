import type { SqlDatabase } from '@orot/storage';
import {
  canonicalRetentionPreparation,
  readRetentionSchemaCookie,
} from './canonicalRetentionSchema';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
export { readRetentionSchemaCookie as readSummarySchemaCookie } from './canonicalRetentionSchema';

type Preparation = Promise<number | undefined>;
const prepared = new WeakMap<object, Preparation>();

export function summaryRetentionPreparation(
  database: SqlDatabase,
  install: (captureCookie: boolean) => Preparation,
) {
  const owner = protectedDatabaseOwnerIdentity(database);
  let local: Preparation | undefined;
  return async () => {
    const canonical = canonicalRetentionPreparation(database);
    if (canonical) return canonical;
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
          const observed = await readRetentionSchemaCookie(database);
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
