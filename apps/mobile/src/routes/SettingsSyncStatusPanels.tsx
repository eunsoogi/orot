import { PageHeading } from '../layout/PageHeading';
import { StyleSheet, View } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { CalendarAutoSyncActions } from '../calendar/useCalendarAutoSync';
import type { HealthKitSyncProgress } from '../healthkit/syncProgress';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { formatDateTime, t } from '../i18n';
import { SettingsCalendarSyncSection } from './SettingsCalendarSyncSection';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

type SavedSyncSnapshot = {
  readonly status: 'complete' | 'retryable';
  readonly updatedAt: string;
} | null;

/** Keeps saved HealthKit status, attempted categories, and calendar synchronization together. */
export function SettingsSyncStatusHealthPanel({
  selected,
  message,
  snapshot,
  attemptedFeatures,
  loadFailed,
  retryReadbackFailed,
  calendarSync,
  progress,
}: {
  readonly selected: readonly HealthKitAutoSyncFeature[];
  readonly message: string;
  readonly snapshot: SavedSyncSnapshot;
  readonly attemptedFeatures: readonly HealthKitAutoSyncFeature[];
  readonly loadFailed: boolean;
  readonly retryReadbackFailed: boolean;
  readonly calendarSync: CalendarAutoSyncActions;
  readonly progress?: HealthKitSyncProgress;
}) {
  const showProgress =
    progress !== undefined &&
    progress.phase === 'running' &&
    progress.features.length > 0;
  return (
    <View style={styles.panel} testID="settings-sync-status-primary">
      <PageHeading testID="settings-sync-status-title">
        {t('settings.syncStatus.title')}
      </PageHeading>
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>
          {t('settings.healthData.lastSync')}
        </Text>
        {/* While running, the progress line below lists the same categories. */}
        {selected.length > 0 && !showProgress ? (
          <Text
            style={styles.featureList}
            testID="settings-sync-selected-features"
          >
            {selected
              .map(feature => t(`healthkit.unifiedImport.feature.${feature}`))
              .join(' · ')}
          </Text>
        ) : null}
        <Text
          accessibilityLiveRegion="polite"
          accessibilityRole={loadFailed ? 'alert' : undefined}
          style={styles.message}
          testID="settings-sync-status-message"
        >
          {message}
        </Text>
        {showProgress ? (
          <Text style={styles.featureList} testID="settings-sync-progress">
            {t('settings.syncStatus.progress', {
              done: progress.succeededCount + progress.failedCount,
              total: progress.features.length,
            })}
            {'\n'}
            {progress.features
              .map(
                item =>
                  `${t(`healthkit.unifiedImport.feature.${item.feature}`)} ${t(
                    `settings.syncStatus.featureState.${item.state}`,
                  )}`,
              )
              .join(' · ')}
          </Text>
        ) : null}
        {attemptedFeatures.length > 0 ? (
          <Text
            style={styles.featureList}
            testID="settings-sync-attempted-features"
          >
            {t('settings.syncStatus.attemptedFeatures', {
              features: attemptedFeatures
                .map(feature => t(`healthkit.unifiedImport.feature.${feature}`))
                .join(' · '),
            })}
          </Text>
        ) : null}
        {snapshot && !retryReadbackFailed ? (
          <Text
            style={styles.timestamp}
            testID="settings-sync-status-updated-at"
          >
            {t('settings.syncStatus.updatedAt', {
              timestamp: formatDateTime(new Date(snapshot.updatedAt)),
            })}
          </Text>
        ) : null}
        {retryReadbackFailed ? (
          <Text
            accessibilityRole="alert"
            style={styles.error}
            testID="settings-sync-status-readback-error"
          >
            {t('settings.syncStatus.readbackError')}
          </Text>
        ) : null}
      </View>
      <SettingsCalendarSyncSection sync={calendarSync} mode="sync" />
    </View>
  );
}

/** Groups controls so their full-height panel can move with native usable regions. */
export function SettingsSyncStatusRecoveryPanel({
  loaded,
  hasSelection,
  retrying,
  onRetry,
}: {
  readonly loaded: boolean;
  readonly hasSelection: boolean;
  readonly retrying: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <View style={styles.panel} testID="settings-sync-status-secondary">
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>
          {t('settings.syncStatus.recovery')}
        </Text>
        <AppButton
          accessibilityState={{ busy: retrying }}
          disabled={!loaded || !hasSelection || retrying}
          onPress={onRetry}
          testID="settings-sync-retry"
          title={
            retrying
              ? t('settings.syncStatus.retrying')
              : t('settings.syncStatus.retry')
          }
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { flexGrow: 1, gap: appSpacing.lg },
  card: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.card,
    borderWidth: 0,
    gap: appSpacing.sm,
    padding: appSpacing.lg,
  },
  sectionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
  },
  featureList: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  message: {
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  timestamp: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.subhead,
  },
  error: {
    color: appColors.danger,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
});
