import { databaseLibraryPath } from './officialDatabaseClient';
import {
  getDatabaseFileState,
  setDatabaseAsideWithoutKey,
} from '../backup/nativeBackupMigration';
import { keyStore } from './canonicalDatabaseKeys';
import { DATABASE_NAME } from './secureDatabase';
import type { StoredDataRecovery } from './storedDataRecovery';
import { forgetStoredRecordsSeenDate } from './storedRecordsSeenDate';

/** Allows the first-run path to create an empty database. */
async function savePendingInitialization(): Promise<void> {
  await keyStore.setDatabaseInitializationState('pending');
  if ((await keyStore.getDatabaseInitializationState()) !== 'pending')
    throw new Error('The database initialization state could not be saved.');
}

/** After the person confirmed starting fresh, allow the existing first-run
 * path to create an empty database with the key that is already stored.
 * Only the device-only initialization marker changes, to `pending`; the key
 * is neither replaced nor removed, and no file is deleted or overwritten.
 * The state is checked again here, so a database or sidecar that appeared
 * meanwhile (a restore that finished) is never replaced.
 * Only a permitted start removes the last-seen date, without waiting for it. */
export async function permitFreshLocalStorage(): Promise<void> {
  const state = await getDatabaseFileState(
    DATABASE_NAME,
    databaseLibraryPath(),
  );
  if (state !== 'missing')
    throw new Error('The stored database is no longer missing.');
  const key = await keyStore.getSecret();
  if (key === null || !/^[0-9a-f]{64}$/i.test(key))
    throw new Error('The existing database key is unavailable.');
  await savePendingInitialization();
  forgetStoredRecordsSeenDate().catch(() => undefined);
}

/** The same choice when the key is missing: the database that cannot be
 * opened is moved aside, never deleted, and the first-run path then makes a
 * new key. Resolves without a change when a key is there after all, so the
 * next open shows the existing records. A key that cannot be read rejects; it
 * is not a missing key.
 * With a database in place, the marker is saved before the move. An app that
 * stops in between starts again either with the file in place and no key,
 * which is this state, or with the file moved and first-run creation permitted.
 * Without one, only the marker keeps the next start from creating an empty
 * database beside the old photos and documents, so they are moved first. */
export async function permitFreshLocalStorageWithoutKey(): Promise<void> {
  if ((await keyStore.getSecret()) !== null) return;
  const state = await getDatabaseFileState(
    DATABASE_NAME,
    databaseLibraryPath(),
  );
  if (state === 'partial')
    throw new Error('Only a part of the stored database is left.');
  if (state === 'missing') {
    if (
      !(await setDatabaseAsideWithoutKey(DATABASE_NAME, databaseLibraryPath()))
    )
      return;
    await savePendingInitialization();
    forgetStoredRecordsSeenDate().catch(() => undefined);
    return;
  }
  const previous = await keyStore.getDatabaseInitializationState();
  let moved = false;
  try {
    await savePendingInitialization();
    // Native code reads the key once more directly before the first move.
    moved = await setDatabaseAsideWithoutKey(
      DATABASE_NAME,
      databaseLibraryPath(),
    );
  } finally {
    // Keep the original outcome; a marker left pending beside a present
    // database permits nothing.
    if (!moved)
      await (
        previous === null
          ? keyStore.clearDatabaseInitializationState()
          : keyStore.setDatabaseInitializationState(previous)
      ).catch(() => undefined);
  }
  if (moved) forgetStoredRecordsSeenDate().catch(() => undefined);
}

/** Only the person's confirmed choice reaches this. An existing key stays, and
 * a database without one is moved aside. */
export const permitConfirmedFreshStart = (reason?: StoredDataRecovery) =>
  reason === 'key-missing'
    ? permitFreshLocalStorageWithoutKey()
    : permitFreshLocalStorage();
