import type { ICloudBackupRestoreNativeModule } from '../backup/iCloudBackupRestoreNative';
import type { FirstRunRestoreGateDependencies } from './useFirstRunRestore';

/** The app's own storage and restore for the first-run gate. */
export function defaultDependencies(
  native: ICloudBackupRestoreNativeModule,
): FirstRunRestoreGateDependencies {
  // Loaded lazily so a launch without the restore bridge reads no storage.
  const keys = () => import('../storage/canonicalDatabaseKeys');
  return {
    native,
    databaseFileState: async () => {
      const [files, secure, sqlite] = await Promise.all([
        import('../backup/nativeBackupMigration'),
        import('../storage/secureDatabase'),
        import('../storage/officialDatabaseClient'),
      ]);
      return files.getDatabaseFileState(
        secure.DATABASE_NAME,
        sqlite.databaseLibraryPath(),
      );
    },
    initializationState: async () =>
      (await keys()).keyStore.getDatabaseInitializationState(),
    hasDatabaseKey: async () =>
      (await (await keys()).keyStore.getSecret()) !== null,
    availability: async () =>
      (
        await import('../backup/iCloudBackupAvailability')
      ).readICloudBackupAvailability(),
    restore: async (snapshotID, options) =>
      (await import('../backup/iCloudBackupRestore')).restoreICloudBackup(
        snapshotID,
        options,
      ),
  };
}
