import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { NativeModules, StyleSheet, View } from 'react-native';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { useNavigationLeaveStateRegistration } from '../navigation';
import type { SelectedAiResolverOptions } from '../aiFeatures/integration/provider';
import { NAVIGATION_CONTENT_GAP } from '../navigation/navigationLayout';
import { SettingsRouteAppInfo, SettingsRouteRow } from './SettingsRouteRows';
import { SettingsBackupRow } from './SettingsBackupRow';
import { processDiagnosticWitnessEnabled } from '../providers/processDiagnosticWitness';
import { ProcessDiagnosticWitnessSection } from './ProcessDiagnosticWitnessSection';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

interface SettingsRouteProps {
  readonly selectedProvider: string;
  readonly selectedAiResolverOptions?: SelectedAiResolverOptions;
  readonly onOpenProviderSettings: () => void;
  readonly onOpenAccounts: () => void;
  readonly onOpenPrivacy: () => void;
  readonly onOpenPrivacyPolicy: () => void;
  readonly onOpenHealthData: () => void;
  readonly onOpenSyncStatus: () => void;
  /** Opens '백업과 복구'; the row is hidden where a caller has no backup destination. */
  readonly onOpenBackup?: () => void;
  readonly onOpenDisplayMode: () => void;
  readonly onOpenNotifications: () => void;
  readonly onOpenMemory: () => void;
  /** Opens the public data credits; the row is hidden where a caller has no data-source destination. */
  readonly onOpenDataSources?: () => void;
}

/** The root list only navigates; persisted controls mount on their own screens. */
export function SettingsRoute({
  onOpenProviderSettings,
  onOpenAccounts,
  onOpenPrivacy,
  onOpenPrivacyPolicy,
  onOpenHealthData,
  onOpenSyncStatus,
  onOpenBackup,
  onOpenDisplayMode,
  onOpenNotifications,
  onOpenMemory,
  onOpenDataSources,
}: SettingsRouteProps) {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  const version = (
    NativeModules.OrotAppMetadata as { version?: string } | undefined
  )?.version;
  return (
    <View style={styles.container}>
      <AdaptiveColumns
        primary={
          <View style={styles.panel} testID="settings-panel">
            <PageHeading testID="settings-title">
              {t('settings.title')}
            </PageHeading>
            <View style={styles.list} testID="settings-destinations">
              <SettingsRouteRow
                symbol="sparkles"
                tone="purple"
                title={t('settings.provider')}
                onPress={onOpenProviderSettings}
                testID="settings-open-provider"
              />
              <SettingsRouteRow
                symbol="person.crop.circle"
                tone="purple"
                title={t('settings.accounts')}
                onPress={onOpenAccounts}
                testID="settings-open-accounts"
              />
              <SettingsRouteRow
                symbol="circle.lefthalf.filled"
                title={t('settings.displayMode')}
                onPress={onOpenDisplayMode}
                testID="settings-open-display-mode"
              />
              <SettingsRouteRow
                symbol="heart.fill"
                tone="pink"
                title={t('settings.healthData')}
                onPress={onOpenHealthData}
                testID="settings-open-health-data"
              />
              <SettingsRouteRow
                symbol="bell.fill"
                tone="pink"
                title={t('settings.notifications')}
                onPress={onOpenNotifications}
                testID="settings-open-notifications"
              />
              <SettingsRouteRow
                symbol="bookmark.fill"
                tone="purple"
                title={t('settings.memory')}
                onPress={onOpenMemory}
                testID="settings-open-memory"
              />
              <SettingsRouteRow
                symbol="checkmark.shield"
                tone="green"
                title={t('settings.permissions')}
                onPress={onOpenPrivacy}
                testID="settings-open-privacy"
              />
              <SettingsRouteRow
                symbol="arrow.triangle.2.circlepath"
                title={t('settings.syncStatus')}
                onPress={onOpenSyncStatus}
                testID="settings-open-sync-status"
              />
              {onOpenBackup ? (
                <SettingsBackupRow onPress={onOpenBackup} />
              ) : null}
              <SettingsRouteRow
                symbol="hand.raised.fill"
                tone="neutral"
                title={t('settings.privacyPolicy')}
                onPress={onOpenPrivacyPolicy}
                testID="settings-open-privacy-policy"
                last={!onOpenDataSources}
              />
              {onOpenDataSources ? (
                <SettingsRouteRow
                  symbol="books.vertical.fill"
                  tone="neutral"
                  title={t('settings.dataSources')}
                  onPress={onOpenDataSources}
                  testID="settings-open-data-sources"
                  last
                />
              ) : null}
            </View>
            <View style={styles.list} testID="settings-version-group">
              <SettingsRouteAppInfo version={version} />
              {processDiagnosticWitnessEnabled() ? (
                <ProcessDiagnosticWitnessSection />
              ) : null}
            </View>
          </View>
        }
        routeKey="settings"
        testID="settings-layout"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    minWidth: 0,
  },
  panel: {
    // The AdaptiveColumns lane already excludes space reserved by navigation.
    width: '100%',
    gap: appSpacing.xl,
    ...pageHeadingStyles.inset,
    // The outer route scroller already supplies the navigation gap.
    paddingBottom: 28 - NAVIGATION_CONTENT_GAP,
  },
  list: {
    // These groups use the same adaptive card surface as the Records tab.
    backgroundColor: appColors.surface,
    borderRadius: appRadii.xl,
    overflow: 'hidden',
  },
});
