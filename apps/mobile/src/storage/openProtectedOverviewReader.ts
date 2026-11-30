import { IOS_LIBRARY_PATH, open } from '@op-engineering/op-sqlite';
import type { readIndependentOverviewSnapshot } from '../routes/overview/independentOverviewSnapshot';

/** Open only the existing encrypted database. Close must acknowledge physical
 * release so a same-owner writer can safely leave its reader drain barrier. */
export function openProtectedOverviewReader(
  name: string,
  key: string,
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
  return {
    execute: (sql, bindings) =>
      typeof closePhysical === 'function'
        ? reader.execute(sql, bindings)
        : Promise.reject(missing()),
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
