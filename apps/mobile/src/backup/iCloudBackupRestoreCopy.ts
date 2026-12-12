import { Alert } from 'react-native';
import { t, type TranslationKey } from '../i18n';
import { readConditions } from './iCloudBackupControllerTypes';
import { formatBackupTime } from './iCloudBackupDisplay';
import { formatBackupSize } from './iCloudBackupStatusCopy';
import type {
  ICloudBackupRestoreFailureCode,
  ICloudBackupRestoreInstall,
  ICloudBackupRestoreNativeModule,
  ICloudBackupRestoreOffer,
} from './iCloudBackupRestoreNative';

const failureKeys: Partial<
  Record<ICloudBackupRestoreFailureCode, TranslationKey>
> = {
  network: 'restore.failed.network',
  damaged: 'restore.failed.damaged',
  deviceStorage: 'restore.failed.deviceStorage',
  newerSchema: 'restore.failed.newerSchema',
  keyUnavailable: 'restore.failed.keyUnavailable',
  icloudSignedOut: 'restore.failed.icloudSignedOut',
  icloudRestricted: 'restore.failed.icloudRestricted',
  databasePresent: 'restore.failed.databasePresent',
  stoppedPartway: 'restore.failed.stoppedPartway',
  zoneMissing: 'restore.failed.noBackup',
};

/** The line under the restore title for each part of a restore. */
export const restoreStageKeys = {
  download: 'restore.progress.downloadPlain',
  verify: 'restore.progress.verify',
  finish: 'restore.progress.finish',
} as const satisfies Record<string, TranslationKey>;

/** What a stopped restore says. Native code undoes a failed placement, so
 * "unchanged" is true for every code except `stoppedPartway`, which says what
 * stayed placed; the rest omit it where the person must fix a cause first. */
export function restoreFailureMessage(
  code: ICloudBackupRestoreFailureCode,
): string {
  const key = failureKeys[code];
  return key ? t(key) : t('restore.failed.body', { code });
}

/** `iPhone · 오늘 14:02 · 12.4MB`. */
export function restoreOfferSummary(
  offer: ICloudBackupRestoreOffer,
  now: number,
): string {
  return t('restore.found.summary', {
    device: offer.deviceLabel || 'iPhone',
    time: formatBackupTime(offer.createdAt, now),
    size: formatBackupSize(offer.totalCipherSize),
  });
}

/** Notes after a restore about device files that were kept, not replaced. */
export function restoreSuccessNotes(
  install: ICloudBackupRestoreInstall,
): string[] {
  const notes: string[] = [];
  if (install.movedAsideFiles > 0)
    notes.push(
      t('restore.success.conflictNote', { count: install.movedAsideFiles }),
    );
  else if (install.preserved) notes.push(t('restore.success.preservedNote'));
  if (install.skippedFiles > 0)
    notes.push(
      t('restore.success.skippedNote', { count: install.skippedFiles }),
    );
  return notes;
}

export type RestoreNetworkChoice =
  { allowsCellularAccess: boolean } | 'offline' | 'cancelled';

/** Wi-Fi downloads right away; on cellular the person agrees to the size
 * first, as for a manual backup (DECISIONS.md §1-C, planning Q4-2). */
export async function chooseRestoreNetwork(
  native: Pick<ICloudBackupRestoreNativeModule, 'conditions'>,
  offer: ICloudBackupRestoreOffer,
): Promise<RestoreNetworkChoice> {
  const { network } = readConditions(
    await native.conditions?.().catch(() => undefined),
  );
  // Without a reading the download is tried on Wi-Fi only.
  if (!native.conditions || network === 'wifi')
    return { allowsCellularAccess: false };
  if (network === 'none') return 'offline';
  return new Promise(resolve => {
    Alert.alert(
      t('restore.cellular.title'),
      t('restore.cellular.body', {
        size: formatBackupSize(offer.totalCipherSize),
      }),
      [
        {
          text: t('restore.cellular.cancel'),
          style: 'cancel',
          onPress: () => resolve('cancelled'),
        },
        {
          text: t('restore.cellular.confirm'),
          onPress: () => resolve({ allowsCellularAccess: true }),
        },
      ],
      { cancelable: false },
    );
  });
}
