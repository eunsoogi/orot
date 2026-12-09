import type { DatabaseFileState } from '@orot/storage';
import { readICloudBackupAvailability } from './iCloudBackupAvailability';
import {
  readRestoreOffers,
  restoreFailureCode,
  type ICloudBackupRestoreNativeModule,
  type ICloudBackupRestoreOffer,
} from './iCloudBackupRestoreNative';

export type FirstRunRestoreCheck =
  | { kind: 'proceed' }
  | { kind: 'found'; offer: ICloudBackupRestoreOffer }
  | { kind: 'checkFailed' };

export interface FirstRunRestoreDependencies {
  native: ICloudBackupRestoreNativeModule;
  databaseFileState(): Promise<DatabaseFileState>;
  initializationState(): Promise<'pending' | 'ready' | null>;
  hasDatabaseKey(): Promise<boolean>;
  availability(): Promise<unknown>;
}

/**
 * Whether this launch is a first run that should look for a backup: no
 * database file, and no sign that one existed on this iPhone. A missing file
 * with a stored key and no first-run marker, or with the `ready` marker, is
 * a lost database; the stored-records screen handles it, with its own restore.
 */
export async function isFirstRunWithoutDatabase(
  dependencies: Omit<FirstRunRestoreDependencies, 'native' | 'availability'>,
): Promise<boolean> {
  try {
    if ((await dependencies.databaseFileState()) !== 'missing') return false;
    const marker = await dependencies.initializationState();
    if (marker === 'pending') return true;
    return marker === null && !(await dependencies.hasDatabaseKey());
  } catch {
    // Startup reads the same state next and reports its own failure.
    return false;
  }
}

/**
 * Looks for this account's Orot backups on a first run (DECISIONS.md Q11):
 * a backup offers the restore; no backup, no iCloud account or a restricted
 * one starts fresh without asking; a failed lookup asks to check again.
 */
export async function lookUpFirstRunBackup(
  dependencies: Pick<FirstRunRestoreDependencies, 'native' | 'availability'>,
): Promise<FirstRunRestoreCheck> {
  const availability = await readICloudBackupAvailability(
    dependencies.availability,
  );
  if (
    availability === 'unavailableInBuild' ||
    availability === 'icloudSignedOut' ||
    availability === 'icloudRestricted'
  )
    return { kind: 'proceed' };
  try {
    // Listing is a small metadata query; it may use cellular data.
    const offers = await readRestoreOffers(dependencies.native, {
      userInitiated: true,
      allowsCellularAccess: true,
    });
    const offer = offers[0];
    return offer ? { kind: 'found', offer } : { kind: 'proceed' };
  } catch (error) {
    const code = restoreFailureCode(error);
    return code === 'zoneMissing' ||
      code === 'icloudSignedOut' ||
      code === 'icloudRestricted'
      ? { kind: 'proceed' }
      : { kind: 'checkFailed' };
  }
}
