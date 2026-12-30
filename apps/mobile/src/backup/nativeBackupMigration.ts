import { optionalNativeModule } from '../native/requireNativeModule';
import type { DatabaseFileState } from '@orot/storage';

export type DatabaseKeyMigrationResult =
  'migrated' | 'alreadyEligible' | 'missing';

interface BackupMigrationNativeModule {
  migrateDatabaseKeyForBackup(): Promise<DatabaseKeyMigrationResult>;
  isDatabaseKeyBackupEligible(): Promise<boolean>;
  databaseFileState(name: string, location: string): Promise<DatabaseFileState>;
  setDatabaseAsideWithoutKey(name: string, location: string): Promise<boolean>;
  prepareRecordingsForBackup(): Promise<number>;
}

function nativeModule(): BackupMigrationNativeModule {
  const module = optionalNativeModule<BackupMigrationNativeModule>(
    'BackupMigrationModule',
  );
  if (!module) {
    throw new Error('The native backup preparation module is unavailable.');
  }
  return module;
}

export async function migrateDatabaseKeyForBackup(): Promise<DatabaseKeyMigrationResult> {
  const result = await nativeModule().migrateDatabaseKeyForBackup();
  if (
    result !== 'migrated' &&
    result !== 'alreadyEligible' &&
    result !== 'missing'
  ) {
    throw new Error('The database key migration returned an invalid result.');
  }
  return result;
}

export async function isDatabaseKeyBackupEligible(): Promise<boolean> {
  const result = await nativeModule().isDatabaseKeyBackupEligible();
  if (typeof result !== 'boolean') {
    throw new Error('The database key backup status is unavailable.');
  }
  return result;
}

export async function getDatabaseFileState(
  name: string,
  location: string,
): Promise<DatabaseFileState> {
  const result = await nativeModule().databaseFileState(name, location);
  if (result !== 'present' && result !== 'missing' && result !== 'partial') {
    throw new Error('The database file state is unavailable.');
  }
  return result;
}

/** Moves a database that has no key to `PreservedBeforeRestore`. Resolves to
 * false, with nothing moved, when the key is there. A rejected move is undone,
 * at the latest by the next `getDatabaseFileState`. */
export async function setDatabaseAsideWithoutKey(
  name: string,
  location: string,
): Promise<boolean> {
  const moved = await nativeModule().setDatabaseAsideWithoutKey(name, location);
  if (typeof moved !== 'boolean') {
    throw new Error('The result of moving the database aside is unavailable.');
  }
  return moved;
}

export async function prepareRecordingsForBackup(): Promise<number> {
  const count = await nativeModule().prepareRecordingsForBackup();
  if (!Number.isInteger(count) || count < 0) {
    throw new Error('The recording backup preparation result is invalid.');
  }
  return count;
}
