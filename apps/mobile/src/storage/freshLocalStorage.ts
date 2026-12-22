import { IOS_LIBRARY_PATH } from '@op-engineering/op-sqlite';
import { getDatabaseFileState } from '../backup/nativeBackupMigration';
import { keyStore } from './canonicalDatabaseKeys';
import { DATABASE_NAME } from './secureDatabase';
import { forgetStoredRecordsSeenDate } from './storedRecordsSeenDate';

/** After the person confirmed starting fresh, allow the existing first-run
 * path to create an empty database with the key that is already stored.
 * Only the device-only initialization marker changes, to `pending`; the key
 * is neither replaced nor removed, and no file is deleted or overwritten.
 * The state is checked again here, so a database or sidecar that appeared
 * meanwhile (a restore that finished) is never replaced.
 * Only a permitted start removes the last-seen date, without waiting for it. */
export async function permitFreshLocalStorage(): Promise<void> {
  const state = await getDatabaseFileState(DATABASE_NAME, IOS_LIBRARY_PATH);
  if (state !== 'missing')
    throw new Error('The stored database is no longer missing.');
  const key = await keyStore.getSecret();
  if (key === null || !/^[0-9a-f]{64}$/i.test(key))
    throw new Error('The existing database key is unavailable.');
  await keyStore.setDatabaseInitializationState('pending');
  if ((await keyStore.getDatabaseInitializationState()) !== 'pending')
    throw new Error('The database initialization state could not be saved.');
  forgetStoredRecordsSeenDate().catch(() => undefined);
}
