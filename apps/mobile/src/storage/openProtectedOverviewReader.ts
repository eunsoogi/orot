import { IOS_LIBRARY_PATH, open } from '@op-engineering/op-sqlite';
import { localDatabaseCommitWaitSql } from './localDatabaseCommitWait';
import type { readIndependentOverviewSnapshot } from '../routes/overview/independentOverviewSnapshot';

/** Open only the existing encrypted database. Close must acknowledge physical
 * release so a same-owner writer can safely leave its reader drain barrier. */
export function openProtectedOverviewReader(
  name: string,
  key: string,
  initialRead = false,
): ReturnType<Parameters<typeof readIndependentOverviewSnapshot>[0]> {
  const reader = open({
    name,
    location: IOS_LIBRARY_PATH,
    encryptionKey: key,
    readOnly: true,
    failOnCreate: true,
  });
  const closePhysical = Reflect.get(reader, 'closeOwnedPhysical') as
    (() => Promise<void>) | undefined;
  const missing = () =>
    new Error('The database reader has no native close receipt.');
  let configured = false;
  return {
    async execute(sql, bindings) {
      if (typeof closePhysical !== 'function') throw missing();
      // The independent connection does not inherit the primary's busy handler.
      // Apply the same bounded wait before any protected cold chart SQL.
      if (initialRead && !configured) {
        await reader.execute(localDatabaseCommitWaitSql);
        configured = true;
      }
      return reader.execute(sql, bindings);
    },
    transaction: work => reader.transaction(work),
    async close() {
      if (typeof closePhysical === 'function') {
        await closePhysical.call(reader);
        return;
      }
      reader.close();
      throw missing();
    },
  };
}
