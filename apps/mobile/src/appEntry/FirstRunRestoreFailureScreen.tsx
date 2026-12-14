import { Alert, Linking } from 'react-native';
import { restoreFailureMessage } from '../backup/iCloudBackupRestoreCopy';
import type { ICloudBackupRestoreFailureCode } from '../backup/iCloudBackupRestoreNative';
import { t } from '../i18n';
import {
  FirstRunRestoreScreen,
  type FirstRunRestoreAction,
} from './FirstRunRestoreScreen';

// Open the store itself until a listing for this app's bundle is confirmed.
const APP_STORE_URL = 'itms-apps://apps.apple.com/';

function openAppStore() {
  Linking.openURL(APP_STORE_URL).catch(() =>
    Alert.alert(t('restore.failed.updateLinkFailed')),
  );
}

/** Keeps the update route ahead of creating a database on a newer-schema refusal. */
export function FirstRunRestoreFailureScreen({
  code,
  onProceed,
  onRetry,
  onStartFresh,
}: {
  code: ICloudBackupRestoreFailureCode;
  onProceed: () => void;
  onRetry: () => void;
  onStartFresh: () => void;
}) {
  const newerSchema = code === 'newerSchema';
  const primary: FirstRunRestoreAction = newerSchema
    ? {
        testID: 'first-run-restore-update',
        title: t('restore.failed.updateApp'),
        accessibilityRole: 'link',
        onPress: openAppStore,
      }
    : {
        testID: 'first-run-restore-retry',
        title: t('restore.failed.retry'),
        onPress: onRetry,
      };

  return (
    <FirstRunRestoreScreen
      testID="first-run-restore-failed"
      alert
      title={t('restore.failed.title')}
      paragraphs={[restoreFailureMessage(code)]}
      actions={
        code === 'databasePresent'
          ? [
              {
                testID: 'first-run-restore-start',
                title: t('restore.success.start'),
                onPress: onProceed,
              },
            ]
          : [
              primary,
              {
                testID: 'first-run-restore-start-fresh',
                variant: newerSchema ? 'secondary' : 'text',
                title: t('restore.failed.startFresh'),
                onPress: onStartFresh,
              },
            ]
      }
    />
  );
}
