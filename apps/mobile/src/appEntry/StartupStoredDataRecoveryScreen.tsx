import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import type { StoredDataRecovery } from '../storage/storedDataRecovery';

const copy = {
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
} as const;

/** Startup notice for stored records that cannot be opened. It explains the
 * state, says that Orot itself cannot restore a backup, and lets the person
 * check again. Only when the database file is missing (its key survived an
 * app deletion) may they start fresh, after one confirmation. Nothing here
 * deletes, replaces or rewrites a stored file or key. */
export function StartupStoredDataRecoveryScreen({
  reason,
  code,
  onCheckAgain,
  onStartFresh,
}: {
  reason: StoredDataRecovery;
  code: string;
  onCheckAgain: () => void;
  /** Resolves once the fresh start was permitted; rejects to stay here. */
  onStartFresh?: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const canStartFresh = reason === 'file-missing' && onStartFresh;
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
          <View style={styles.section}>
            <AppText accessibilityRole="header" style={styles.heading}>
              {t('storageRecovery.backup.title')}
            </AppText>
            <AppText style={styles.body}>
              {t('storageRecovery.backup.body')}
            </AppText>
          </View>
          {failed ? (
            <AppText accessibilityRole="alert" style={styles.body}>
              {t('storageRecovery.startFreshFailed')}
            </AppText>
          ) : null}
          {confirming ? (
            <View
              testID="startup-stored-data-confirm"
              style={styles.section}
              accessibilityLiveRegion="polite"
            >
              <AppText accessibilityRole="header" style={styles.heading}>
                {t('storageRecovery.confirm.title')}
              </AppText>
              <AppText style={styles.body}>
                {t('storageRecovery.confirm.body')}
              </AppText>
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
          ) : (
            <View style={styles.actions}>
              <AppButton
                testID="startup-stored-data-check"
                variant={canStartFresh ? 'secondary' : 'primary'}
                title={t('storageRecovery.checkAgain')}
                onPress={onCheckAgain}
              />
              {canStartFresh ? (
                <AppButton
                  testID="startup-stored-data-start"
                  variant="primary"
                  title={t('storageRecovery.startFresh')}
                  onPress={() => setConfirming(true)}
                />
              ) : null}
            </View>
          )}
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
  actions: { gap: 12 },
  title: { fontSize: 20, fontWeight: '600' },
  heading: { fontSize: 15, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 22, color: appColors.secondary },
  code: { textAlign: 'center', fontSize: 13, color: appColors.secondary },
});
