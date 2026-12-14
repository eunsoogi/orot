import { optionalNativeModule } from '../native/requireNativeModule';
import type { ICloudBackupSchedulingNative } from './iCloudBackupController';

interface ICloudBackupAvailabilityNative {
  availability(): Promise<unknown>;
  accountState(options: object): Promise<unknown>;
}

export interface ICloudBackupRunNativeModule {
  prepareBackup(options: object): Promise<unknown>;
  runBackup(
    token: string,
    schemaVersion: number,
    options: object,
  ): Promise<unknown>;
  discardBackup(token: string): Promise<unknown>;
}

type ICloudBackupEventModule = ICloudBackupSchedulingNative & {
  addListener(eventType: string): void;
  removeListeners(count: number): void;
};

export interface ICloudBackupRestoreNativeModule {
  restoreOffers(options: object): Promise<unknown>;
  hasRestoreKey(keyID: string): Promise<unknown>;
  prepareRestore(snapshotID: string, options: object): Promise<unknown>;
  installRestore(token: string): Promise<unknown>;
  discardRestore(token: string): Promise<unknown>;
  /** Stops a running download; missing from builds before #3343. */
  cancelRestore?(): Promise<unknown>;
  conditions?(): Promise<unknown>;
}

type ICloudBackupNativeModule = ICloudBackupAvailabilityNative &
  ICloudBackupEventModule &
  ICloudBackupRunNativeModule &
  ICloudBackupRestoreNativeModule;

export function optionalICloudBackupModule() {
  return optionalNativeModule<ICloudBackupNativeModule>('ICloudBackupModule');
}
