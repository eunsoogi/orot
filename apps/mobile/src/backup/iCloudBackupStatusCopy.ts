import { t } from '../i18n';
import type { ICloudBackupFailureCode } from './iCloudBackupRun';

export type ICloudBackupAction =
  | 'backupNow'
  | 'retry'
  | 'openSettings'
  | 'enableAutoBackup'
  /** Asks with the `backup.adoptAccount.*` dialog, then backs up with
   * `adoptAccount: true`. */
  | 'adoptAccount';

export interface ICloudBackupFailureContext {
  code: ICloudBackupFailureCode;
  /** The user's automatic backup setting. */
  autoBackupEnabled: boolean;
  /** Whether the failed run was an automatic one. */
  automatic: boolean;
  /** Bytes still needed, when a run recorded them. Native failure codes
   * carry no size today, so this is usually absent. */
  requiredBytes?: number;
  /** A numeric diagnostic code for `failed`. Native failures carry none
   * today, so the code part of the copy is usually left out. */
  diagnosticCode?: number;
  /** `마지막 백업: {time}`, shown under the network wait when known. */
  lastSuccess?: string;
}

export interface ICloudBackupStatusCopy {
  title: string;
  body?: string;
  actions: ICloudBackupAction[];
  /** Waits for a condition and retries by itself; no action is needed. */
  waiting: boolean;
}

/** `840KB` · `12.4MB` · `1.2GB` (design §1-A). */
export function formatBackupSize(bytes: number): string {
  const units = ['KB', 'MB', 'GB', 'TB'] as const;
  let value = Math.max(bytes, 0) / 1024;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  // Whole kilobytes and values of 100 or more need no decimal.
  const rounded =
    unit === 0 || value >= 100
      ? Math.round(value)
      : Math.round(value * 10) / 10;
  return `${rounded}${units[unit]}`;
}

const knownSize = (bytes: number | undefined) =>
  typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0
    ? formatBackupSize(bytes)
    : undefined;

const copy = (
  title: string,
  actions: ICloudBackupAction[],
  body?: string,
  waiting = false,
): ICloudBackupStatusCopy => ({
  title,
  ...(body !== undefined && { body }),
  actions,
  waiting,
});

/** The settings copy and actions for a failed or blocked backup. */
export function describeICloudBackupFailure(
  context: ICloudBackupFailureContext,
): ICloudBackupStatusCopy {
  const size = knownSize(context.requiredBytes);
  switch (context.code) {
    case 'unavailableInBuild':
      return copy(
        t('backup.state.unavailableInBuild.title'),
        [],
        t('backup.state.unavailableInBuild.body'),
      );
    case 'icloudSignedOut':
      return copy(
        t('backup.state.icloudSignedOut.title'),
        ['openSettings'],
        t('backup.state.icloudSignedOut.body'),
      );
    case 'icloudRestricted':
      return copy(
        t('backup.state.icloudRestricted.title'),
        [],
        t('backup.state.icloudRestricted.body'),
      );
    case 'icloudTemporarilyUnavailable':
    case 'couldNotDetermine':
      return copy(
        t('backup.state.temporarilyUnavailable.title'),
        [],
        t('backup.state.temporarilyUnavailable.body'),
        true,
      );
    // Internal retry codes are never shown; they wait like the network.
    case 'network':
    case 'retryLater':
    case 'limitExceeded':
      return copy(
        t('backup.state.network.title'),
        [],
        context.lastSuccess,
        true,
      );
    case 'zoneMissing':
      return copy(
        t('backup.state.zoneReset.title'),
        ['backupNow'],
        t('backup.state.zoneReset.body'),
      );
    case 'accountChanged':
      // Only an automatic backup that is still switched on was "stopped".
      return context.autoBackupEnabled && context.automatic
        ? copy(
            t('backup.state.accountChangedAuto.title'),
            ['enableAutoBackup'],
            t('backup.state.accountChangedAuto.body'),
          )
        : copy(
            t('backup.state.accountChanged.title'),
            ['adoptAccount'],
            t('backup.state.accountChanged.body'),
          );
    case 'quotaExceeded':
      return copy(
        t('backup.state.quotaExceeded.title'),
        ['openSettings', 'retry'],
        size
          ? t('backup.state.quotaExceeded.body', { size })
          : t('backup.state.quotaExceeded.bodyNoSize'),
      );
    case 'deviceStorage':
      return copy(
        t('backup.state.deviceStorage.title'),
        ['retry'],
        size
          ? t('backup.state.deviceStorage.body', { size })
          : t('backup.state.deviceStorage.bodyNoSize'),
      );
    case 'keyUnavailable':
      return copy(
        t('backup.state.keyUnavailable.title'),
        ['retry'],
        t('backup.state.keyUnavailable.body'),
      );
    case 'failed':
      return copy(
        t('backup.state.failed.title'),
        ['retry'],
        context.diagnosticCode === undefined
          ? t('backup.state.failed.bodyNoCode')
          : t('backup.state.failed.body', { code: context.diagnosticCode }),
      );
  }
}

// Synthetic comparison input 2.
