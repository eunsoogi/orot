import { useState, type ComponentType, type ReactNode } from 'react';
import { Alert } from 'react-native';
import { t } from '../i18n';
import { availableRestoreNative } from '../backup/iCloudBackupRestoreNative';
import {
  restoreFailureMessage,
  restoreOfferSummary,
  restoreStageKeys as stageKeys,
} from '../backup/iCloudBackupRestoreCopy';
import { formatBackupTime } from '../backup/iCloudBackupDisplay';
import { defaultDependencies } from './firstRunRestoreDependencies';
import { FirstRunRestoreScreen } from './FirstRunRestoreScreen';
import { StartupLoadingScreen } from './StartupLoadingScreen';
import { useCheckingPhase } from './useCheckingPhase';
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
  const { step, lookUp, restore, proceed, checkingKey, checkKey, cancel } =
    useFirstRunRestore(dependencies);
  const phase = useCheckingPhase(step.kind === 'checking');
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
          paragraphs={[
            phase === 'hint' ? t('restore.checkingHint') : undefined,
            phase === 'slow' ? t('restore.checkingSlow') : undefined,
          ]}
          actions={
            phase === 'slow'
              ? [
                  {
                    ...startFresh(true),
                    title: t('restore.checking.startFresh'),
                  },
                ]
              : []
          }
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
            step.stillMissing
              ? t('restore.key.waiting.stillMissing')
              : undefined,
          ]}
          actions={[
            {
              testID: 'first-run-restore-key-check',
              title: t('restore.key.waiting.check'),
              busy: checkingKey,
              onPress: () => checkKey(step.offer),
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
          status={t(stageKeys[step.stage])}
          // The cancel button goes away after the download.
          focusStatus={step.stage === 'verify'}
          paragraphs={[t('restore.progress.keepOpen')]}
          actions={
            step.stage === 'download'
              ? [
                  {
                    testID: 'first-run-restore-cancel',
                    variant: 'text',
                    title: t('restore.progress.cancel'),
                    busy: step.cancelling,
                    accessibilityLabel: step.cancelling
                      ? t('restore.progress.cancelling')
                      : undefined,
                    onPress: cancel,
                  },
                ]
              : []
          }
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
