import { AccessibilityInfo } from 'react-native';
import { t } from '../i18n';
import { describeICloudBackupDisplay } from './iCloudBackupDisplay';
import {
  confirmAdoptAccount,
  confirmCellularBackup,
} from './iCloudBackupPrompts';
import { iCloudBackupController } from './useICloudBackup';

/** Backs up now, asking first on cellular data, then returns any announcement. */
export async function backUpNow(adopt: boolean): Promise<string | undefined> {
  const controller = iCloudBackupController();
  const { network } = await controller.conditions();
  if (network === 'cellular' && !(await confirmCellularBackup())) return;
  const result = await controller.backUpNow({
    allowsCellularAccess: network === 'cellular',
    ...(adopt && { adoptAccount: true }),
  });
  if (result?.status === 'committed') return t('backup.done.announce');
  // iOS does not announce the card's live region when its state changes.
  if (result?.status === 'failed')
    return describeICloudBackupDisplay({
      ...controller.getSnapshot(),
      now: Date.now(),
    }).title;
  return undefined;
}

/** Moves backups to the signed-in account and keeps them automatic. */
export async function adoptAccount(): Promise<void> {
  if (!(await confirmAdoptAccount())) return;
  await iCloudBackupController().setAutoBackup(true);
  const announcement = await backUpNow(true);
  if (announcement) AccessibilityInfo.announceForAccessibility(announcement);
}
