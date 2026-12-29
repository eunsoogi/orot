import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Linking, View } from 'react-native';
import { t, type TranslationKey } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import type { StoredDataRecovery } from '../storage/storedDataRecovery';
import type { ICloudBackupRestoreStage } from '../backup/iCloudBackupRestore';
import { restoreStageKeys as stageKeys } from '../backup/iCloudBackupRestoreCopy';
import {
  StoredDataRestoreError,
  type StoredDataRestore,
} from './storedDataRestore';
import { useStoredRecordsSeenLine } from './useStoredRecordsSeenLine';
import { storedDataRecoveryStyles as styles } from './storedDataRecoveryStyles';
import { presentConfirmation } from '../ui/confirmDialog';

/** Apple's guide to restoring an iPhone from an iCloud backup. */
export const ICLOUD_RESTORE_GUIDE_URL =
  'https://support.apple.com/ko-kr/guide/iphone/iph1624229a/ios';

type SectionCopy = { title: TranslationKey; body: TranslationKey };
const copy: Record<StoredDataRecovery, SectionCopy> = {
  'file-missing': {
    title: 'storageRecovery.fileMissing.title',
    body: 'storageRecovery.fileMissing.body',
  },
  'key-missing': {
    title: 'storageRecovery.keyMissing.title',
    body: 'storageRecovery.keyMissing.body',
  },
  partial: {
    title: 'storageRecovery.partial.title',
    body: 'storageRecovery.partial.body',
  },
};

/** What the person can do, in screen order. A restore of the device backup
 * comes back with the key only on the iPhone that made it, so a missing key
 * first asks about a move from another iPhone. */
const deviceRestoreSteps = {
  first: {
    title: 'storageRecovery.check.title',
    body: 'storageRecovery.check.body',
  },
  second: {
    title: 'storageRecovery.restore.title',
    body: 'storageRecovery.restore.body',
  },
  warning: 'storageRecovery.warning',
} as const;
const keyMissingSections = {
  first: {
    title: 'storageRecovery.keyMissing.moved.title',
    body: 'storageRecovery.keyMissing.moved.body',
  },
  second: {
    title: 'storageRecovery.keyMissing.sameDevice.title',
    body: 'storageRecovery.keyMissing.sameDevice.body',
  },
  warning: 'storageRecovery.keyMissing.warning',
} as const;

function Section({ title, body, note }: SectionCopy & { note?: string }) {
  return (
    <View style={styles.section}>
      <AppText accessibilityRole="header" style={styles.heading}>
        {t(title)}
      </AppText>
      <AppText style={styles.body}>{t(body)}</AppText>
      {note ? <AppText style={styles.body}>{note}</AppText> : null}
    </View>
  );
}

/** Offer recovery before starting fresh. Only a missing database allows
 * a fresh start, and only after explicit confirmation. */
export function StartupStoredDataRecoveryScreen({
  reason,
  code,
  onCheckAgain,
  onStartFresh,
  restore,
}: {
  reason: StoredDataRecovery;
  code: string;
  onCheckAgain: () => void;
  /** Resolves once the fresh start was permitted; rejects to stay here. */
  onStartFresh?: () => Promise<void>;
  /** An in-app restore offered first, when one is available. */
  restore?: StoredDataRestore;
}) {
  const lastSeen = useStoredRecordsSeenLine();
  const keyMissing = reason === 'key-missing';
  const guidance = keyMissing ? keyMissingSections : deviceRestoreSteps;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const canStartFresh = reason === 'file-missing' && onStartFresh;
  const [restoreFailed, setRestoreFailed] = useState<string>();
  // Shown only once the check said yes, so the item never appears and goes.
  const [restoreUsable, setRestoreUsable] = useState(!restore?.available);
  const [stage, setStage] = useState<ICloudBackupRestoreStage>();
  const keepOpen = t('restore.progress.keepOpen');
  const firstStage = useRef(true);
  // The first visible stage may differ on retry. Speak the reminder once per run.
  useEffect(() => {
    if (!stage) return;
    const text = t(stageKeys[stage]);
    AccessibilityInfo.announceForAccessibility(
      firstStage.current ? text + ' ' + keepOpen : text,
    );
    firstStage.current = false;
  }, [stage, keepOpen]);
  useEffect(() => {
    let current = true;
    restore
      ?.available?.(reason)
      .then(usable => current && setRestoreUsable(usable))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [restore, reason]);
  const shownRestore = restoreUsable ? restore : undefined;
  const [guideFailed, setGuideFailed] = useState(false);
  const fail = (show: (shown: boolean) => void, key: TranslationKey) => {
    show(true);
    AccessibilityInfo.announceForAccessibility(t(key));
  };
  const runRestore = async () => {
    if (!restore || busy) return;
    setBusy(true);
    firstStage.current = true;
    setRestoreFailed(undefined);
    try {
      await restore.run(setStage);
      onCheckAgain();
    } catch (error) {
      if (error instanceof StoredDataRestoreError && error.cancelled) return;
      const message =
        error instanceof StoredDataRestoreError
          ? error.message
          : t('storageRecovery.restoreFailed');
      setRestoreFailed(message);
      AccessibilityInfo.announceForAccessibility(message);
    } finally {
      setBusy(false);
      setStage(undefined);
    }
  };
  const startFresh = async () => {
    if (!onStartFresh || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await onStartFresh();
    } catch {
      fail(setFailed, 'storageRecovery.startFreshFailed');
    } finally {
      setBusy(false);
    }
  };
  // The system alert takes VoiceOver focus, reads the question, and returns
  // focus to the button on cancel; the inline version did none of that.
  const confirmStartFresh = () => {
    presentConfirmation(
      t('storageRecovery.confirm.title'),
      t('storageRecovery.confirm.body'),
      [
        { text: t('storageRecovery.cancel'), style: 'cancel' },
        {
          text: t('storageRecovery.confirm.action'),
          style: 'destructive',
          onPress: () => {
            startFresh().catch(() => undefined);
          },
        },
      ],
      { cancelable: false },
    );
  };
  const openGuide = () => {
    setGuideFailed(false);
    Linking.openURL(ICLOUD_RESTORE_GUIDE_URL).catch(() =>
      fail(setGuideFailed, 'storageRecovery.restore.linkFailed'),
    );
  };
  return (
    <SafeAreaLayout
      scrollable
      outerScrollIndicator
      scrollTestID="startup-stored-data-recovery"
      scrollContentStyle={styles.surface}
    >
      <View style={styles.group}>
        <AppText accessibilityRole="header" style={styles.title}>
          {t(copy[reason].title)}
        </AppText>
        <AppText style={styles.body}>{t(copy[reason].body)}</AppText>
        {shownRestore ? (
          <View testID="startup-stored-data-app-restore" style={styles.section}>
            <Section title={shownRestore.title} body={shownRestore.body} />
            <AppButton
              testID="startup-stored-data-app-restore-run"
              busy={busy}
              title={t(shownRestore.action)}
              onPress={runRestore}
            />
            {stage ? (
              <View testID="startup-stored-data-app-restore-progress">
                <AppText style={styles.body}>{t(stageKeys[stage])}</AppText>
                <AppText style={styles.body}>{keepOpen}</AppText>
              </View>
            ) : null}
            {restoreFailed ? (
              <AppText accessibilityRole="alert" selectable style={styles.body}>
                {restoreFailed}
              </AppText>
            ) : null}
          </View>
        ) : null}
        <Section {...guidance.first} note={keyMissing ? undefined : lastSeen} />
        <Section
          {...guidance.second}
          note={keyMissing ? lastSeen : undefined}
        />
        <AppButton
          testID="startup-stored-data-restore-guide"
          variant="secondary"
          title={t('storageRecovery.restore.link')}
          accessibilityHint={t('storageRecovery.restore.linkHint')}
          onPress={openGuide}
        />
        {guideFailed ? (
          <AppText selectable style={styles.body}>
            {t('storageRecovery.restore.linkFailed')}
          </AppText>
        ) : null}
        <View testID="startup-stored-data-warning" style={styles.warningBox}>
          <AppText style={styles.warning}>{t(guidance.warning)}</AppText>
        </View>
        <AppButton
          testID="startup-stored-data-check"
          title={t('storageRecovery.checkAgain')}
          onPress={onCheckAgain}
        />
        {failed ? (
          <AppText accessibilityRole="alert" style={styles.body}>
            {t('storageRecovery.startFreshFailed')}
          </AppText>
        ) : null}
        {canStartFresh ? (
          <View style={styles.section}>
            <AppText accessibilityRole="header" style={styles.heading}>
              {t('storageRecovery.fresh.title')}
            </AppText>
            <AppButton
              testID="startup-stored-data-start"
              variant="text"
              busy={busy}
              title={t('storageRecovery.startFresh')}
              onPress={confirmStartFresh}
            />
          </View>
        ) : null}
        <AppText testID="startup-recovery-code" selectable style={styles.code}>
          {t('assistantAppearance.errorCode', { code })}
        </AppText>
      </View>
    </SafeAreaLayout>
  );
}
