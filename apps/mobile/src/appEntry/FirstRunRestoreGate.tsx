import { useState, type ComponentType, type ReactNode } from 'react';
import { Alert } from 'react-native';
import { t } from '../i18n';
import {
  availableRestoreNative,
  type ICloudBackupRestoreNativeModule,
} from '../backup/iCloudBackupRestoreNative';
import {
  restoreFailureMessage,
  restoreOfferSummary,
} from '../backup/iCloudBackupRestoreCopy';
import { formatBackupTime } from '../backup/iCloudBackupDisplay';
import { FirstRunRestoreScreen } from './FirstRunRestoreScreen';
import { StartupLoadingScreen } from './StartupLoadingScreen';
import {
  useFirstRunRestore,
  type FirstRunRestoreGateDependencies,
} from './useFirstRunRestore';

/** Asks once before starting without the backup; nothing is deleted. */
function confirmStartFresh(unreachable: boolean, proceed: () => void) {
  Alert.alert(
    t('restore.startFresh.title'),
    [
      unreachable ? t('restore.startFresh.unreachableNote') : undefined,
      t('restore.startFresh.body'),
    ]
      .filter(Boolean)
      .join(' '),
    [
      { text: t('restore.startFresh.cancel'), style: 'cancel' },
      { text: t('restore.startFresh.confirm'), onPress: proceed },
    ],
  );
}

/** Offers the Orot iCloud backup before a first run creates an empty
 * database. Renders the app once there is nothing to restore, the person
 * chose to start fresh, or the restore finished. */
export function FirstRunRestoreGate({
  dependencies,
  children,
}: {
  dependencies: FirstRunRestoreGateDependencies | undefined;
  children: ReactNode;
}) {
  const { step, lookUp, restore, proceed } = useFirstRunRestore(dependencies);
  const [now] = useState(() => Date.now());
  const startFresh = (unreachable: boolean) => ({
    testID: 'first-run-restore-start-fresh',
    variant: 'text' as const,
    onPress: () => confirmStartFresh(unreachable, proceed),
  });
  switch (step.kind) {
    case 'done':
      return children;
    case 'starting':
      return <StartupLoadingScreen />;
    case 'checking':
      return (
        <FirstRunRestoreScreen
          testID="first-run-restore-checking"
          progress
          title={t('restore.checking')}
          paragraphs={[t('restore.checkingHint')]}
        />
      );
    case 'checkFailed':
      return (
        <FirstRunRestoreScreen
          testID="first-run-restore-check-failed"
          title={t('restore.checkFailed.title')}
          paragraphs={[t('restore.checkFailed.body')]}
          actions={[
            {
              testID: 'first-run-restore-check-again',
              title: t('restore.checkFailed.retry'),
              onPress: lookUp,
            },
            { ...startFresh(true), title: t('restore.checkFailed.startFresh') },
          ]}
        />
      );
    case 'found':
      return (
        <FirstRunRestoreScreen
          testID="first-run-restore-found"
          title={t('restore.found.title')}
          paragraphs={[
            t('restore.found.body'),
            restoreOfferSummary(step.offer, now),
          ]}
          actions={[
            {
              testID: 'first-run-restore-run',
              title: t('restore.found.restore'),
              onPress: () => restore(step.offer),
            },
            { ...startFresh(false), title: t('restore.found.startFresh') },
          ]}
        />
      );
    case 'keyWaiting':
      return (
        <FirstRunRestoreScreen
          testID="first-run-restore-key-waiting"
          progress
          title={t('restore.key.waiting.title')}
          paragraphs={[
            t('restore.key.waiting.body'),
            t('restore.key.waiting.keychainHint'),
          ]}
          actions={[
            {
              testID: 'first-run-restore-key-check',
              title: t('restore.key.waiting.check'),
              onPress: () => restore(step.offer),
            },
            {
              ...startFresh(false),
              title: t('restore.key.waiting.startFresh'),
            },
          ]}
        />
      );
    case 'restoring':
      return (
        <FirstRunRestoreScreen
          testID="first-run-restore-progress"
          progress
          title={t('restore.progress.title')}
          paragraphs={[t('restore.progress.keepOpen')]}
        />
      );
    case 'success':
      return (
        <FirstRunRestoreScreen
          testID="first-run-restore-success"
          title={t('restore.success.title')}
          paragraphs={[
            t('restore.success.body', {
              time: formatBackupTime(step.offer.createdAt, now),
            }),
            ...step.notes,
          ]}
          actions={[
            {
              testID: 'first-run-restore-start',
              title: t('restore.success.start'),
              onPress: proceed,
            },
          ]}
        />
      );
    case 'failed':
      return (
        <FirstRunRestoreScreen
          testID="first-run-restore-failed"
          alert
          title={t('restore.failed.title')}
          paragraphs={[restoreFailureMessage(step.code)]}
          actions={
            step.code === 'databasePresent'
              ? [
                  {
                    testID: 'first-run-restore-start',
                    title: t('restore.success.start'),
                    onPress: proceed,
                  },
                ]
              : [
                  {
                    testID: 'first-run-restore-retry',
                    title: t('restore.failed.retry'),
                    onPress: () => restore(step.offer),
                  },
                  {
                    ...startFresh(false),
                    title: t('restore.failed.startFresh'),
                  },
                ]
          }
        />
      );
  }
}

function defaultDependencies(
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
        import('@op-engineering/op-sqlite'),
      ]);
      return files.getDatabaseFileState(
        secure.DATABASE_NAME,
        sqlite.IOS_LIBRARY_PATH,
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

let appDependencies: FirstRunRestoreGateDependencies | undefined | null = null;

export function withFirstRunRestore<P extends object>(
  Component: ComponentType<P>,
) {
  return function FirstRunRestoreEntry(props: P) {
    if (appDependencies === null) {
      const native = availableRestoreNative();
      appDependencies = native ? defaultDependencies(native) : undefined;
    }
    return (
      <FirstRunRestoreGate dependencies={appDependencies}>
        <Component {...props} />
      </FirstRunRestoreGate>
    );
  };
}
