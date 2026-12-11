import { StyleSheet, View } from 'react-native';
import type { CalendarAutoSyncActions } from '../calendar/useCalendarAutoSync';
import {
  healthKitAutoSyncFeatures,
  type HealthKitAutoSyncFeature,
} from '../healthkit/autoSyncCheckpoint';
import type {
  HealthKitSyncFeatureState,
  HealthKitSyncProgress,
} from '../healthkit/syncProgress';
import { formatDateTime, t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { SettingsCalendarSyncSection } from './SettingsCalendarSyncSection';
import { SettingsRecentSyncRow } from './SettingsRecentSyncRow';

type SyncState = HealthKitSyncFeatureState;

interface RecentSyncListProps {
  readonly calendar: CalendarAutoSyncActions;
  readonly message: string;
  readonly selected: readonly HealthKitAutoSyncFeature[];
  readonly snapshot: { readonly updatedAt: string } | null;
  readonly healthState: SyncState;
  readonly progress: HealthKitSyncProgress;
  readonly readbackFailed: boolean;
  readonly onReload?: () => void;
  readonly onRetry: () => void;
  readonly retryDisabled: boolean;
  readonly retryBusy: boolean;
}

/** Only per-category progress proves an individual outcome. The older durable
 * aggregate checkpoint is shown separately and cannot turn unknown rows green. */
export function SettingsRecentSyncList({
  calendar,
  message,
  selected,
  snapshot,
  healthState,
  progress,
  readbackFailed,
  onReload,
  onRetry,
  retryDisabled,
  retryBusy,
}: RecentSyncListProps) {
  return (
    <View style={styles.list} testID="settings-recent-sync">
      <Text accessibilityRole="header" style={styles.title}>
        {t('settings.healthData.lastSync')}
      </Text>
      {healthKitAutoSyncFeatures.map(feature => (
        <SettingsRecentSyncRow
          key={feature}
          id={`settings-sync-category-${feature}`}
          state={
            selected.includes(feature)
              ? (progress.features.find(item => item.feature === feature)
                  ?.state ?? 'pending')
              : 'pending'
          }
          title={t(`healthkit.unifiedImport.feature.${feature}`)}
        />
      ))}
      <SettingsCalendarSyncSection sync={calendar} mode="recent" />
      <SettingsRecentSyncRow
        id="settings-health-resync"
        title={t('settings.syncStatus.healthData')}
        state={healthState}
      >
        <Text
          accessibilityLiveRegion="polite"
          accessibilityRole={onReload ? 'alert' : undefined}
          style={styles.note}
          testID="settings-sync-status-message"
        >
          {message}
        </Text>
        {snapshot ? (
          <Text style={styles.note} testID="settings-sync-status-updated-at">
            {t('settings.syncStatus.updatedAt', {
              timestamp: formatDateTime(new Date(snapshot.updatedAt)),
            })}
          </Text>
        ) : null}
        {readbackFailed ? (
          <Text
            accessibilityRole="alert"
            style={styles.note}
            testID="settings-sync-status-readback-error"
          >
            {t('settings.syncStatus.readbackError')}
          </Text>
        ) : null}
        {onReload ? (
          <AppButton
            onPress={onReload}
            size="compact"
            title={t('appointments.retry')}
            testID="health-data-status-retry"
            variant="secondary"
          />
        ) : null}
        <AppButton
          accessibilityState={{ busy: retryBusy }}
          disabled={retryDisabled}
          onPress={onRetry}
          size="compact"
          testID="settings-sync-retry"
          title={t(
            retryBusy
              ? 'settings.syncStatus.retrying'
              : 'settings.syncStatus.retry',
          )}
          variant="secondary"
        />
      </SettingsRecentSyncRow>
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    padding: appSpacing.lg,
  },
  title: {
    fontSize: appFontSizes.headline,
    fontWeight: '700',
    color: appColors.text,
  },
  note: { fontSize: appFontSizes.subhead, color: appColors.secondary },
});
