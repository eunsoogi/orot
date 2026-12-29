import { CURRENT_SCHEMA_VERSION, type DatabaseFileState } from '@orot/storage';
import {
  importDatabaseSnapshot,
  type ICloudBackupRestoreDatabaseDriver,
} from './iCloudBackupRestoreDatabase';
import {
  availableRestoreNative,
  ICloudBackupRestoreError,
  installRestore,
  prepareRestore,
  restoreFailureCode,
  type ICloudBackupRestoreResult,
  type ICloudBackupRestoreNativeModule,
} from './iCloudBackupRestoreNative';
import { forgetDerivedDatabaseKeys } from '../storage/derivedDatabaseKeys';
import { suspendScreenReads } from '../storage/committedScreenRead';
import { duringLocalActivity } from '../localDataClear/localDataClearActivity';

/** The steps a restore screen shows; only `download` can be cancelled. */
export type ICloudBackupRestoreStage = 'download' | 'verify' | 'finish';

export interface ICloudBackupRestoreOptions {
  allowsCellularAccess: boolean;
  onStage?(stage: ICloudBackupRestoreStage): void;
  /** True once the person cancelled the download. */
  cancelled?(): boolean;
}

export interface ICloudBackupRestoreDependencies {
  native: ICloudBackupRestoreNativeModule | undefined;
  databaseFileState(): Promise<DatabaseFileState>;
  /**
   * The device database key the restored file is encrypted with: the stored
   * key when there is one, never replaced; otherwise a new key, created only
   * where first-run setup may create one.
   */
  databaseKey(state: DatabaseFileState): Promise<string>;
  driver: ICloudBackupRestoreDatabaseDriver;
  currentSchemaVersion: number;
}

/** Whether a backup offer needs a newer app, before inspecting its manifest. */
export function needsNewerRestoreSchema(schemaVersion: number): boolean {
  return schemaVersion > CURRENT_SCHEMA_VERSION;
}

/** Refuses an offer before asking for a key or network consent. */
export function assertSupportedRestoreSchema(schemaVersion: number) {
  if (needsNewerRestoreSchema(schemaVersion))
    throw new ICloudBackupRestoreError('newerSchema');
}

/**
 * Restores one backup into an iPhone that has no Orot database. Order:
 * 1. stop when a database exists, before anything is downloaded;
 * 2. settle the device database key;
 * 3. download and check the snapshot in a private restore folder; a newer
 *    snapshot is refused from its manifest before the payload is downloaded;
 * 4. import the database there under the device key, without the transfer
 *    consents of the backup, and check it;
 * 5. native code places files without overwriting, then the database.
 * A failure before step 5 removes the restore folder and leaves the device
 * as it was, and so does a cancel, which is honoured until step 5 starts.
 * Rejects with an `ICloudBackupRestoreError`.
 */
export async function restoreICloudBackup(
  snapshotID: string,
  options: ICloudBackupRestoreOptions,
  dependencies?: ICloudBackupRestoreDependencies,
): Promise<ICloudBackupRestoreResult> {
  try {
    return await duringLocalActivity('backup', async () =>
      restore(
        snapshotID,
        options,
        dependencies ?? (await defaultDependencies()),
      ),
    );
  } catch (error) {
    throw error instanceof ICloudBackupRestoreError
      ? error
      : new ICloudBackupRestoreError(restoreFailureCode(error));
  }
}

async function restore(
  snapshotID: string,
  { allowsCellularAccess, onStage, cancelled }: ICloudBackupRestoreOptions,
  dependencies: ICloudBackupRestoreDependencies,
): Promise<ICloudBackupRestoreResult> {
  const { native } = dependencies;
  const stopIfCancelled = () => {
    if (cancelled?.()) throw new ICloudBackupRestoreError('cancelled');
  };
  if (!native) throw new ICloudBackupRestoreError('unavailableInBuild');
  const state = await dependencies.databaseFileState();
  // Cancellation during lookup ends this attempt even if a database appeared.
  // A retry checks the file again before requesting a key or a download.
  stopIfCancelled();
  if (state === 'present')
    throw new ICloudBackupRestoreError('databasePresent');
  const databaseKey = await dependencies.databaseKey(state);
  onStage?.('download');
  // A cancel tapped before the download starts must not download anything.
  stopIfCancelled();
  const prepared = await prepareRestore(native, snapshotID, {
    userInitiated: true,
    allowsCellularAccess,
    maxSchemaVersion: dependencies.currentSchemaVersion,
  }).catch((error: unknown) => {
    stopIfCancelled();
    throw error;
  });
  let consentsRemoved: boolean;
  try {
    stopIfCancelled();
    onStage?.('verify');
    // Native code already refused a newer snapshot before its payload; this
    // keeps the import safe if that check is ever skipped.
    if (prepared.schemaVersion > dependencies.currentSchemaVersion)
      throw new ICloudBackupRestoreError('newerSchema');
    try {
      consentsRemoved = await importDatabaseSnapshot(
        {
          directory: prepared.directory,
          snapshotName: prepared.snapshotName,
          snapshotKey: prepared.key,
          restoredName: prepared.restoredName,
          databaseKey,
          schemaVersion: prepared.schemaVersion,
        },
        dependencies.driver,
      );
    } catch {
      throw new ICloudBackupRestoreError('damaged');
    }
    // A database that appeared meanwhile stays; native code checks again.
    if ((await dependencies.databaseFileState()) === 'present')
      throw new ICloudBackupRestoreError('databasePresent');
  } catch (error) {
    await native.discardRestore(prepared.token).catch(() => undefined);
    throw error;
  }
  // Native code removes the restore folder whether placing succeeds or not.
  onStage?.('finish');
  // The restored file never reuses a key derived for the earlier one.
  forgetDerivedDatabaseKeys();
  try {
    // No screen reader stays open on, or reopens, a file being placed.
    const install = await suspendScreenReads(() =>
      installRestore(native, prepared.token),
    );
    return { ...install, consentsRemoved };
  } finally {
    forgetDerivedDatabaseKeys();
  }
}

async function defaultDependencies(): Promise<ICloudBackupRestoreDependencies> {
  const [sqlite, storage, files, keys, secure] = await Promise.all([
    import('@op-engineering/op-sqlite'),
    import('@orot/storage'),
    import('./nativeBackupMigration'),
    import('../storage/canonicalDatabaseKeys'),
    import('../storage/secureDatabase'),
  ]);
  const databaseFileState = () =>
    files.getDatabaseFileState(secure.DATABASE_NAME, sqlite.IOS_LIBRARY_PATH);
  return {
    native: availableRestoreNative(),
    databaseFileState,
    async databaseKey(state) {
      const stored = await keys.keyStore.getSecret();
      if (stored !== null) {
        if (!/^[0-9a-f]{64}$/i.test(stored))
          throw new Error('The database key is invalid.');
        return stored;
      }
      // Creates a key and the pending first-run marker only on a fresh
      // install; refuses where an existing database would need its own key.
      return storage.resolveDatabaseKey(
        keys.keyStore,
        keys.fillSecureRandomBytes,
        async () => state,
      );
    },
    driver: {
      create: (location, name, encryptionKey) =>
        sqlite.open({ name, location, encryptionKey }),
      openExisting: (location, name, encryptionKey) =>
        sqlite.open({
          name,
          location,
          encryptionKey,
          readOnly: true,
          failOnCreate: true,
        }),
    },
    currentSchemaVersion: storage.CURRENT_SCHEMA_VERSION,
  };
}
