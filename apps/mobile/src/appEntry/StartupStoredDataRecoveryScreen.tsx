import { useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import type { TranslationKey } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import type { StoredDataRecovery } from '../storage/storedDataRecovery';
import type { StoredDataRestore } from './storedDataRestore';

/** Apple's guide to restoring an iPhone from an iCloud backup. */
export const ICLOUD_RESTORE_GUIDE_URL =
  'https://support.apple.com/ko-kr/guide/iphone/iph1624229a/ios';

const copy: Record<
  StoredDataRecovery,
  { title: TranslationKey; body: TranslationKey }
> = {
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

function Section({
  title,
  body,
}: {
  title: TranslationKey;
  body: TranslationKey;
}) {
  return (
    <View style={styles.section}>
      <AppText accessibilityRole="header" style={styles.heading}>
        {t(title)}
      </AppText>
      <AppText style={styles.body}>{t(body)}</AppText>
    </View>
  );
}

/** Startup notice for stored records that cannot be opened. Restoring the
 * iCloud device backup comes first: the cause, how to check the last backup,
 * how to restore with Apple's guide, and what not to do before restoring.
 * Only for a missing database file, and only below that guidance, may the
 * person start fresh after one explicit confirmation. Nothing here deletes,
 * replaces or rewrites a stored file or the database key. */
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
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const canStartFresh = reason === 'file-missing' && onStartFresh;
  const [restoreFailed, setRestoreFailed] = useState(false);
  const runRestore = async () => {
    if (!restore || busy) return;
    setBusy(true);
    setRestoreFailed(false);
    try {
      await restore.run();
      onCheckAgain();
    } catch {
      setRestoreFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const startFresh = async () => {
    if (!onStartFresh || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await onStartFresh();
    } catch {
      setFailed(true);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SafeAreaLayout scrollable={false}>
      <ScrollView
        testID="startup-stored-data-recovery"
        contentContainerStyle={styles.surface}
      >
        <View style={styles.group}>
          <AppText accessibilityRole="header" style={styles.title}>
            {t(copy[reason].title)}
          </AppText>
          <AppText style={styles.body}>{t(copy[reason].body)}</AppText>
          {restore ? (
            <View
              testID="startup-stored-data-app-restore"
              style={styles.section}
            >
              <Section title={restore.title} body={restore.body} />
              <AppButton
                testID="startup-stored-data-app-restore-run"
                busy={busy}
                title={t(restore.action)}
                onPress={runRestore}
              />
              {restoreFailed ? (
                <AppText accessibilityRole="alert" style={styles.body}>
                  {t('storageRecovery.restoreFailed')}
                </AppText>
              ) : null}
            </View>
          ) : null}
          <Section
            title="storageRecovery.check.title"
            body="storageRecovery.check.body"
          />
          <Section
            title="storageRecovery.restore.title"
            body="storageRecovery.restore.body"
          />
          <AppButton
            testID="startup-stored-data-restore-guide"
            variant="secondary"
            title={t('storageRecovery.restore.link')}
            onPress={() => {
              Linking.openURL(ICLOUD_RESTORE_GUIDE_URL).catch(() => undefined);
            }}
          />
          <AppText
            testID="startup-stored-data-warning"
            accessibilityRole="alert"
            style={styles.warning}
          >
            {t('storageRecovery.warning')}
          </AppText>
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
          {canStartFresh && !confirming ? (
            <View style={styles.section}>
              <AppText accessibilityRole="header" style={styles.heading}>
                {t('storageRecovery.fresh.title')}
              </AppText>
              <AppButton
                testID="startup-stored-data-start"
                variant="text"
                title={t('storageRecovery.startFresh')}
                onPress={() => setConfirming(true)}
              />
            </View>
          ) : null}
          {canStartFresh && confirming ? (
            <View
              testID="startup-stored-data-confirm"
              style={styles.section}
              accessibilityLiveRegion="polite"
            >
              <Section
                title="storageRecovery.confirm.title"
                body="storageRecovery.confirm.body"
              />
              <AppButton
                testID="startup-stored-data-confirm-start"
                variant="destructive"
                busy={busy}
                title={t('storageRecovery.confirm.action')}
                onPress={startFresh}
              />
              <AppButton
                variant="cancel"
                disabled={busy}
                title={t('storageRecovery.cancel')}
                onPress={() => setConfirming(false)}
              />
            </View>
          ) : null}
          <AppText
            testID="startup-recovery-code"
            selectable
            style={styles.code}
          >
            {t('assistantAppearance.errorCode', { code })}
          </AppText>
        </View>
      </ScrollView>
    </SafeAreaLayout>
  );
}

const styles = StyleSheet.create({
  surface: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  group: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: 16 },
  section: { gap: 8 },
  title: { fontSize: 20, fontWeight: '600' },
  heading: { fontSize: 15, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 22, color: appColors.secondary },
  warning: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  code: { textAlign: 'center', fontSize: 13, color: appColors.secondary },
});
