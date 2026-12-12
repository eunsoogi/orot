import { AccessibilityInfo } from 'react-native';
import { t } from '../i18n';
import { describeICloudBackupDisplay } from './iCloudBackupDisplay';
import {
  confirmAdoptAccount,
  confirmCellularBackup,
} from './iCloudBackupPrompts';
import { iCloudBackupController } from './useICloudBackup';

/** Backs up now, asking first on cellular data. Resolves after the run. */
export async function backUpNow(adopt: boolean): Promise<void> {
  const controller = iCloudBackupController();
  const { network } = await controller.conditions();
  if (network === 'cellular' && !(await confirmCellularBackup())) return;
  const result = await controller.backUpNow({
    allowsCellularAccess: network === 'cellular',
    ...(adopt && { adoptAccount: true }),
  });
  if (result?.status === 'committed')
    AccessibilityInfo.announceForAccessibility(t('backup.done.announce'));
  // iOS reads no live region, so the card's new state is read once here.
  else if (result?.status === 'failed')
    AccessibilityInfo.announceForAccessibility(
      describeICloudBackupDisplay({
        ...controller.getSnapshot(),
        now: Date.now(),
      }).title,
    );
}

/** Moves backups to the signed-in account and keeps them automatic. */
export async function adoptAccount(): Promise<void> {
  if (!(await confirmAdoptAccount())) return;
  await iCloudBackupController().setAutoBackup(true);
  await backUpNow(true);
}
