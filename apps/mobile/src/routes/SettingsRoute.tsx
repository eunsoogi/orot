import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { StyleSheet, View } from 'react-native';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { t } from '../i18n';
import { settingsGroupGap, settingsListSurface } from './settingsListColors';
import { useNavigationLeaveStateRegistration } from '../navigation';
import type { SelectedAiResolverOptions } from '../aiFeatures/integration/provider';
import { NAVIGATION_CONTENT_GAP } from '../navigation/navigationLayout';
import { SettingsBackupRow } from './SettingsBackupRow';
import { SettingsRouteAppInfo, SettingsRouteRow } from './SettingsRouteRows';
import { processDiagnosticWitnessEnabled } from '../providers/processDiagnosticWitness';
import { ProcessDiagnosticWitnessSection } from './ProcessDiagnosticWitnessSection';
import { appSpacing } from '../layout/appSpacing';
import { readNativeAppVersion } from '../native/appMetadata';
import { AppText } from '../layout/AppText';
import { appTypography } from '../layout/appTypography';
import { AvatarArtwork } from '../assistantAppearance/AvatarArtwork';
import { defaultAssistantName } from '../assistantAppearance/appearance';
import { useAssistantAppearance } from '../assistantAppearance/AssistantAppearanceProvider';
import { SettingsListRowFrame } from './SettingsListRowFrame';
import { openLocalDataClear } from '../localDataClear/localDataClearSession';

interface SettingsRouteProps {
  readonly selectedProvider: string;
  readonly selectedAiResolverOptions?: SelectedAiResolverOptions;
  readonly onOpenProviderSettings: () => void;
  readonly onOpenAccounts: () => void;
  readonly onOpenDiet?: () => void;
  readonly onOpenPrivacy: () => void;
  readonly onOpenPrivacyPolicy: () => void;
  readonly onOpenDisplayMode: () => void;
  readonly onOpenNotifications: () => void;
  readonly onOpenMemory: () => void;
  /** Opens the public data credits; the row is hidden where a caller has no data-source destination. */
  readonly onOpenDataSources?: () => void;
  /** Opens the read-only AI tool catalog; hidden where a caller has no such destination. */
  readonly onOpenAiTools?: () => void;
  /** Opens the deletion of all data; hidden where a caller has no such destination. */
  readonly onOpenDeleteData?: () => void;
}

/** The root list only navigates; persisted controls mount on their own screens. */
export function SettingsRoute({
  onOpenProviderSettings,
  onOpenAccounts,
  onOpenDiet,
  onOpenPrivacy,
  onOpenPrivacyPolicy,
  onOpenDisplayMode,
  onOpenNotifications,
  onOpenMemory,
  onOpenDataSources,
  onOpenAiTools,
  onOpenDeleteData,
}: SettingsRouteProps) {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  const version = readNativeAppVersion();
  const appearance = useAssistantAppearance()?.value;
  return (
    <View style={styles.container}>
      <AdaptiveColumns
        primary={
          <View style={styles.panel} testID="settings-panel">
            <PageHeading testID="settings-title">
              {t('settings.title')}
            </PageHeading>
            <View style={styles.list} testID="settings-assistant-group">
              {/* This is the saved identity, not a second appearance editor. */}
              <View style={styles.assistant} testID="settings-assistant-header">
                <AvatarArtwork
                  avatar={appearance?.avatar ?? 'neutral'}
                  size={40}
                />
                <SettingsListRowFrame last={false}>
                  <AppText
                    accessibilityRole="header"
                    style={appTypography.title2}
                  >
                    {appearance?.name ?? defaultAssistantName}
                  </AppText>
                </SettingsListRowFrame>
              </View>
              <SettingsRouteRow
                symbol="point.3.connected.trianglepath.dotted"
                tone="purple"
                title={t('settings.externalProviders')}
                onPress={onOpenAccounts}
                testID="settings-open-accounts"
              />
              <SettingsRouteRow
                symbol="person.crop.circle"
                tone="purple"
                title={t('settings.featureModels')}
                onPress={onOpenProviderSettings}
                testID="settings-open-provider"
              />
              {onOpenDiet ? (
                <SettingsRouteRow
                  symbol="fork.knife"
                  tone="purple"
                  title={t('navigation.tabs.diet')}
                  onPress={onOpenDiet}
                  testID="settings-open-diet"
                />
              ) : null}
              <SettingsRouteRow
                symbol="bookmark.fill"
                tone="purple"
                title={t('settings.memory')}
                onPress={onOpenMemory}
                testID="settings-open-memory"
                last={!onOpenAiTools}
              />
              {onOpenAiTools ? (
                <SettingsRouteRow
                  symbol="wrench.and.screwdriver"
                  tone="purple"
                  title={t('settings.assistantTools')}
                  onPress={onOpenAiTools}
                  testID="settings-open-ai-tools"
                  last
                />
              ) : null}
            </View>
            <View style={styles.list} testID="settings-destinations">
              <SettingsRouteRow
                symbol="circle.lefthalf.filled"
                title={t('settings.displayMode')}
                onPress={onOpenDisplayMode}
                testID="settings-open-display-mode"
              />
              <SettingsRouteRow
                symbol="bell.fill"
                tone="pink"
                title={t('settings.notifications')}
                onPress={onOpenNotifications}
                testID="settings-open-notifications"
              />
              <SettingsBackupRow onPress={onOpenPrivacy} />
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
            {onOpenDeleteData ? (
              <View style={styles.list} testID="settings-delete-data-group">
                <SettingsRouteRow
                  symbol="trash.fill"
                  tone="pink"
                  title={t('deleteAllData.title')}
                  onPress={() => {
                    openLocalDataClear();
                    onOpenDeleteData();
                  }}
                  testID="settings-open-delete-data"
                  last
                />
              </View>
            ) : null}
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
    gap: settingsGroupGap,
    ...pageHeadingStyles.inset,
    // The outer route scroller already supplies the navigation gap.
    paddingBottom: 28 - NAVIGATION_CONTENT_GAP,
  },
  list: settingsListSurface,
  assistant: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 64,
    gap: appSpacing.md,
    paddingHorizontal: appSpacing.lg,
  },
});
