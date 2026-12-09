import { Alert } from 'react-native';
import { t } from '../i18n';

function confirm(
  title: string,
  body: string,
  cancel: string,
  action: string,
): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      title,
      body,
      [
        { text: cancel, style: 'cancel', onPress: () => resolve(false) },
        // A plain action: backing up loses nothing, so it is not destructive.
        { text: action, style: 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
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
