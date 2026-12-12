import { PageHeading } from '../layout/PageHeading';
import { settingsPageInsets } from '../layout/settingsPagePresentation';
import { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { settingsListColors } from './settingsListColors';
import { settingsSubsectionStyles } from './SettingsSubsection';
import { SettingsPermissionRow } from './SettingsPermissionRow';
import { InferenceConsentSettings } from '../agent/execution/InferenceConsentSettings';
import { SettingsDietMenuAutoAnalysisSection } from './SettingsDietMenuAutoAnalysisSection';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

/** Measures privacy panels while keeping OS-owned permissions and consent scope explicit. */
export function SettingsPrivacyRoute({
  policy = false,
  onOpenMenuAnalysis,
}: {
  readonly policy?: boolean;
  readonly onOpenMenuAnalysis?: () => void;
} = {}) {
  const navigationInset = settingsPageInsets(useNavigationContentInset());
  // This page owns the scroll viewport; the panels retain their readable inset.
  const edge = useNavigationEdgeVerticalScroll({
    trailingPadding: navigationInset.paddingRight,
  });
  const [isClearingConsent, setIsClearingConsent] = useState(false);
  const handleConsentClearingChange = useCallback((clearing: boolean) => {
    setIsClearingConsent(clearing);
  }, []);
  useNavigationLeaveStateRegistration({
    canLeave: !isClearingConsent,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: isClearingConsent,
    revision: 0,
    inputRevision: 0,
  });

  return (
    <ScrollView
      testID="settings-privacy-scroll"
      {...edge.indicatorProps}
      contentContainerStyle={[
        styles.container,
        navigationInset,
        edge.contentStyle,
      ]}
      style={[styles.scrollView, edge.scrollViewStyle]}
    >
      <AdaptiveColumns
        primary={
          <View style={styles.pageSections}>
            <PageHeading
              testID={
                policy
                  ? 'settings-privacy-policy-title'
                  : 'settings-privacy-title'
              }
            >
              {t(policy ? 'settings.privacyPolicy' : 'settings.permissions')}
            </PageHeading>
            {!policy ? (
              <SettingsPermissionList disabled={isClearingConsent} />
            ) : (
              <View style={styles.secondaryColumn}>
                <View
                  style={styles.externalSection}
                  testID="settings-privacy-policy-summary"
                >
                  <Text accessibilityRole="header" style={styles.policyTitle}>
                    {t('settings.externalTransfer')}
                  </Text>
                  <Text style={styles.policyBody}>
                    {t('settings.externalTransferSummary')}
                  </Text>
                  <Text style={styles.policyBody}>
                    {t('provider.selection.remotePrivacy')}
                  </Text>
                </View>
                <View style={styles.switchSection}>
                  <SettingsDietMenuAutoAnalysisSection
                    refreshKey={isClearingConsent}
                    onOpenConsent={onOpenMenuAnalysis}
                  />
                </View>
                <View
                  style={styles.externalSection}
                  testID="settings-privacy-external-transfer"
                >
                  <InferenceConsentSettings
                    onClearingChange={handleConsentClearingChange}
                  />
                </View>
              </View>
            )}
          </View>
        }
        routeKey={policy ? 'settings-privacy-policy' : 'settings-privacy'}
        testID="settings-privacy-columns"
      />
    </ScrollView>
  );
}

/** Real OS permission descriptions and the single link to iOS settings. */
export function SettingsPermissionList({
  disabled = false,
}: {
  readonly disabled?: boolean;
}) {
  const [settingsError, setSettingsError] = useState(false);
  function openSystemSettings() {
    setSettingsError(false);
    // Permission ownership stays with iOS; the app never presents pretend toggles.
    return Linking.openSettings().catch(() => setSettingsError(true));
  }

  return (
    <View style={styles.secondaryColumn}>
      <View
        style={settingsSubsectionStyles.card}
        testID="settings-privacy-permissions"
      >
        <SettingsPermissionRow
          testID="privacy-microphone-information"
          summary={t('settings.permission.microphone')}
          title={t('settings.permission.microphoneTitle')}
        />
        <SettingsPermissionRow
          testID="privacy-speech-information"
          summary={t('settings.permission.speechRecognition')}
          title={t('settings.permission.speechRecognitionTitle')}
        />
        <SettingsPermissionRow
          detail={t('healthkit.commonObservations.localOnly')}
          testID="privacy-health-information"
          summary={t('settings.permission.healthData')}
          title={t('settings.healthPrivacy')}
        />
        <SettingsPermissionRow
          last
          detail={t('calendar.permissionExplanation')}
          testID="privacy-calendar-information"
          summary={t('settings.permission.calendar')}
          title={t('settings.calendarPrivacy')}
        />
      </View>
      <Pressable
        accessibilityState={{ disabled: disabled }}
        accessibilityRole="button"
        disabled={disabled}
        onPress={openSystemSettings}
        style={[styles.settingsAction, disabled && styles.disabledAction]}
        testID="privacy-open-system-settings"
      >
        <Text style={styles.settingsActionTitle}>
          {t('settings.openSystemSettings')}
        </Text>
        <Text accessibilityElementsHidden style={styles.chevron}>
          ›
        </Text>
      </Pressable>
      {settingsError ? (
        <Text
          accessibilityRole="alert"
          style={styles.error}
          testID="privacy-open-system-settings-error"
        >
          {t('settings.openSystemSettingsError')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  container: {
    flexGrow: 1,
    gap: appSpacing.xl,
  },
  pageSections: { gap: appSpacing.xl },
  externalSection: {
    backgroundColor: settingsListColors.row,
    borderRadius: appRadii.card,
    gap: appSpacing.sm,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
  },
  switchSection: {
    backgroundColor: settingsListColors.row,
    borderRadius: appRadii.card,
  },
  policyTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  policyBody: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  secondaryColumn: { gap: appSpacing.md, minWidth: 0 },
  settingsAction: {
    alignItems: 'center',
    backgroundColor: settingsListColors.row,
    borderRadius: appRadii.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 56,
    paddingHorizontal: appSpacing.lg,
  },
  disabledAction: { opacity: 0.45 },
  settingsActionTitle: {
    color: appColors.primaryText,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  chevron: {
    color: appColors.primaryText,
    fontSize: appFontSizes.sectionLarge,
    marginLeft: appSpacing.md,
  },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
