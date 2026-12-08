import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import BackupStatusRecovery from '../backup/BackupStatusRecovery';
import type { BackupPreparationDisplayState } from '../backup/useBackupPreparation';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

interface SettingsBackupRouteProps {
  readonly state: BackupPreparationDisplayState;
  readonly onPrepare: () => Promise<void>;
}

/** Keeps app-owned preparation separate from iCloud recovery owned by iOS. */
export function SettingsBackupRoute({
  state,
  onPrepare,
}: SettingsBackupRouteProps) {
  const navigationInset = useNavigationContentInset();
  // This page owns the scroll viewport; the panels retain their readable inset.
  const edge = useNavigationEdgeVerticalScroll({
    trailingPadding: navigationInset.paddingRight ?? 0,
  });
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    // App owns the preparation task, which continues when this detail is closed.
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });

  return (
    <ScrollView
      {...edge.indicatorProps}
      contentContainerStyle={[
        styles.scrollContent,
        navigationInset,
        edge.contentStyle,
      ]}
      style={[styles.scrollView, edge.scrollViewStyle]}
      testID="settings-backup-scroll"
    >
      <AdaptiveColumns
        primary={
          <View style={styles.column}>
            <Text
              accessibilityRole="header"
              style={styles.title}
              testID="settings-backup-title"
            >
              {t('backup.pageTitle')}
            </Text>
            <Text style={styles.subtitle}>{t('backup.pageDescription')}</Text>
            <SettingsBackupSections state={state} onPrepare={onPrepare} />
          </View>
        }
        testID="settings-backup-layout"
      />
    </ScrollView>
  );
}

/** Backup preparation stays app-owned; iCloud recovery stays in iOS Settings. */
export function SettingsBackupSections({
  state,
  onPrepare,
}: SettingsBackupRouteProps) {
  const [settingsError, setSettingsError] = useState(false);
  function openSystemSettings() {
    setSettingsError(false);
    return Linking.openSettings().catch(() => setSettingsError(true));
  }
  return (
    <>
      <View style={styles.section} testID="settings-backup-status-panel">
        <Text style={styles.sectionTitle}>{t('backup.localPreparation')}</Text>
        <BackupStatusRecovery state={state} onRetry={onPrepare} />
      </View>
      <View style={styles.section} testID="settings-backup-recovery-panel">
        <View style={styles.recoveryStatus}>
          <Text style={styles.sectionTitle}>{t('backup.recoveryStatus')}</Text>
          <Text
            style={styles.statusValue}
            testID="settings-backup-recovery-state"
          >
            {t('backup.recoveryNotChecked')}
          </Text>
        </View>
        <Text style={styles.body}>{t('backup.icloudGuidance')}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={openSystemSettings}
          style={styles.settingsAction}
          testID="backup-open-system-settings"
        >
          <Text style={styles.actionTitle}>{t('backup.openSettings')}</Text>
          <Text accessibilityElementsHidden style={styles.chevron}>
            ›
          </Text>
        </Pressable>
        {settingsError ? (
          <Text
            accessibilityRole="alert"
            style={styles.error}
            testID="backup-open-system-settings-error"
          >
            {t('settings.openSystemSettingsError')}
          </Text>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    backgroundColor: appColors.background,
    paddingTop: appSpacing.lg,
  },
  column: {
    flexGrow: 1,
    minWidth: 0,
    gap: appSpacing.xl,
    paddingHorizontal: appSpacing.xl,
    paddingBottom: appSpacing.bottom,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.screenTitle,
    fontWeight: '700',
  },
  subtitle: {
    color: appColors.secondary,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  section: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.xl,
    borderWidth: 0,
    gap: appSpacing.md,
    padding: appSpacing.lg,
  },
  sectionTitle: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
  },
  recoveryStatus: { gap: appSpacing.tight },
  statusValue: {
    color: appColors.text,
    fontSize: appFontSizes.title1,
    fontWeight: '700',
  },
  body: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  settingsAction: {
    alignItems: 'center',
    borderTopColor: appColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingTop: appSpacing.sm,
  },
  actionTitle: {
    color: appColors.primaryText,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  chevron: {
    color: appColors.primaryText,
    fontSize: appFontSizes.sectionLarge,
  },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
