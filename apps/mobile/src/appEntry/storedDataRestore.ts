import { Alert } from 'react-native';
import { t, type TranslationKey } from '../i18n';
import type { StoredDataRecovery } from '../storage/storedDataRecovery';
import {
  availableRestoreNative,
  hasRestoreKey,
  ICloudBackupRestoreError,
  readRestoreOffers,
  restoreFailureCode,
  type ICloudBackupRestoreInstall,
  type ICloudBackupRestoreNativeModule,
} from '../backup/iCloudBackupRestoreNative';
import {
  assertSupportedRestoreSchema,
  type ICloudBackupRestoreOptions,
  type ICloudBackupRestoreStage,
} from '../backup/iCloudBackupRestore';
import {
  chooseRestoreNetwork,
  restoreFailureMessage,
  restoreSuccessNotes,
} from '../backup/iCloudBackupRestoreCopy';

/** An in-app restore the stored-records screen can offer before Apple's
 * device restore guidance, such as restoring from an Orot iCloud backup.
 * `run` resolves after the restored records are in place; the screen then
 * checks storage again. It rejects to stay on the screen. */
export interface StoredDataRestore {
  readonly title: TranslationKey;
  readonly body: TranslationKey;
  readonly action: TranslationKey;
  /** `onStage` tells which part of the restore runs, for a progress line. */
  run(onStage?: (stage: ICloudBackupRestoreStage) => void): Promise<void>;
  /** Whether the restore can help with this problem; shown until it says no. */
  available?(reason: StoredDataRecovery): Promise<boolean>;
}

/** A restore that stopped. `message` explains why; `cancelled` means the
 * person declined, so nothing is reported. */
export class StoredDataRestoreError extends Error {
  constructor(
    message: string,
    readonly cancelled = false,
  ) {
    super(message);
    this.name = 'StoredDataRestoreError';
  }
}

export interface StoredDataRestoreDependencies {
  native: ICloudBackupRestoreNativeModule;
  hasDatabaseKey(): Promise<boolean>;
  availability(): Promise<string>;
  restore(
    snapshotID: string,
    options: ICloudBackupRestoreOptions,
  ): Promise<ICloudBackupRestoreInstall>;
  notify(notes: string[]): Promise<void>;
}

const stop = (code: Parameters<typeof restoreFailureMessage>[0]) =>
  new StoredDataRestoreError(restoreFailureMessage(code));

/** Restores the newest Orot iCloud backup into the missing database. */
export function iCloudStoredDataRestore(
  dependencies: StoredDataRestoreDependencies,
): StoredDataRestore {
  const { native } = dependencies;
  return {
    title: 'storageRecovery.appRestore.title',
    body: 'storageRecovery.appRestore.body',
    action: 'storageRecovery.appRestore.action',
    async available(reason) {
      // An existing database is never replaced, so a missing key cannot be
      // fixed here; leftover files without the main file need the stored key.
      if (reason === 'key-missing') return false;
      if (reason === 'partial' && !(await dependencies.hasDatabaseKey()))
        return false;
      return (await dependencies.availability()) !== 'unavailableInBuild';
    },
    async run(onStage) {
      try {
        const offer = (
          await readRestoreOffers(native, {
            userInitiated: true,
            allowsCellularAccess: true,
          })
        )[0];
        if (!offer) throw new ICloudBackupRestoreError('zoneMissing');
        await assertSupportedRestoreSchema(offer.schemaVersion);
        if (!(await hasRestoreKey(native, offer.keyID)))
          throw new ICloudBackupRestoreError('keyUnavailable');
        const network = await chooseRestoreNetwork(native, offer);
        if (network === 'cancelled')
          throw new StoredDataRestoreError('cancelled', true);
        if (network === 'offline') throw stop('network');
        const install = await dependencies.restore(offer.snapshotID, {
          ...network,
          onStage,
        });
        await dependencies.notify(restoreSuccessNotes(install));
      } catch (error) {
        throw error instanceof StoredDataRestoreError
          ? error
          : stop(restoreFailureCode(error));
      }
    },
  };
}

function notifyWithAlert(notes: string[]): Promise<void> {
  if (notes.length === 0) return Promise.resolve();
  return new Promise(resolve => {
    Alert.alert(t('restore.success.title'), notes.join('\n\n'), [
      { text: t('restore.success.start'), onPress: () => resolve() },
    ]);
  });
}

/** The single connection point for an in-app restore: the Orot iCloud
 * backup when the app has its restore bridge, otherwise none, and the screen
 * offers only the iCloud device restore guidance. */
let connected: StoredDataRestore | undefined | null = null;

export function availableStoredDataRestore(): StoredDataRestore | undefined {
  if (connected !== null) return connected;
  const native = availableRestoreNative();
  connected = native ? appRestore(native) : undefined;
  return connected;
}

function appRestore(native: ICloudBackupRestoreNativeModule) {
  return iCloudStoredDataRestore({
    native,
    hasDatabaseKey: async () =>
      (await (
        await import('../storage/canonicalDatabaseKeys')
      ).keyStore.getSecret()) !== null,
    availability: async () =>
      (
        await import('../backup/iCloudBackupAvailability')
      ).readICloudBackupAvailability(),
    restore: async (snapshotID, options) =>
      (await import('../backup/iCloudBackupRestore')).restoreICloudBackup(
        snapshotID,
        options,
      ),
    notify: notifyWithAlert,
  });
}
