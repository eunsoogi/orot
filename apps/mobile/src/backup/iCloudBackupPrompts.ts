import { confirmDialog } from '../ui/confirmDialog';
import { t } from '../i18n';

function confirm(
  title: string,
  body: string,
  cancel: string,
  action: string,
): Promise<boolean> {
  return confirmDialog({
    title,
    message: body,
    cancelLabel: cancel,
    confirmLabel: action,
    // Backing up loses nothing, so the action is not destructive.
    tone: 'default',
  });
}

/** Asks before a manual backup uses cellular data (design §1-A, Q4). The
 * size of a run is not known before it starts, so the copy names none. */
export function confirmCellularBackup(): Promise<boolean> {
  return confirm(
    t('backup.cellular.title'),
    t('backup.cellular.bodyNoSize'),
    t('backup.cellular.cancel'),
    t('backup.cellular.confirm'),
  );
}

/** Asks before backups move to the Apple account now signed in. */
export function confirmAdoptAccount(): Promise<boolean> {
  return confirm(
    t('backup.adoptAccount.title'),
    t('backup.adoptAccount.body'),
    t('backup.adoptAccount.cancel'),
    t('backup.adoptAccount.confirm'),
  );
}
