import type { ReactNode } from 'react';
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
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { SettingsCalendarSyncSection } from './SettingsCalendarSyncSection';
import { SettingsRecentSyncRow } from './SettingsRecentSyncRow';
import { SettingsSubsection } from './SettingsSubsection';
import { settingsInsetListSurface } from './settingsListColors';

type SyncState = HealthKitSyncFeatureState;

interface RecentSyncListProps {
  readonly calendar: CalendarAutoSyncActions;
  readonly calendarBusy?: boolean;
  readonly message: string;
  readonly selectionKnown: boolean;
  readonly selected: readonly HealthKitAutoSyncFeature[];
  readonly snapshot: {
    readonly updatedAt: string;
    readonly status?: SyncState;
  } | null;
  readonly progress: HealthKitSyncProgress;
  readonly readbackFailed: boolean;
  readonly loadFailed?: boolean;
  readonly onToggleFeature?: (feature: HealthKitAutoSyncFeature) => void;
  readonly selectionDisabled?: boolean;
  readonly selectionNotice?: ReactNode;
  readonly onRetry: () => void;
  readonly retryDisabled: boolean;
  readonly retryBusy: boolean;
}

/** Only per-category progress proves an individual outcome. The older durable
 * aggregate checkpoint is shown separately and cannot turn unknown rows green. */
export function SettingsRecentSyncList({
  calendar,
  calendarBusy,
  message,
  selected,
  selectionKnown,
  snapshot,
  progress,
  readbackFailed,
  loadFailed,
  onToggleFeature,
  selectionDisabled = false,
  selectionNotice,
  onRetry,
  retryDisabled,
  retryBusy,
}: RecentSyncListProps) {
  return (
    <SettingsSubsection
      testID="settings-recent-sync"
      title={t('settings.healthData.lastSync')}
    >
      <View style={settingsInsetListSurface} testID="settings-recent-sync-card">
        {healthKitAutoSyncFeatures.map(feature => (
          <SettingsRecentSyncRow
            key={feature}
            id={`settings-sync-category-${feature}`}
            state={
              !selectionKnown
                ? 'indeterminate'
                : !selected.includes(feature)
                  ? 'disabled'
                  : (progress.features.find(item => item.feature === feature)
                      ?.state ??
                    (snapshot || readbackFailed || loadFailed
                      ? 'indeterminate'
                      : 'pending'))
            }
            title={t(`healthkit.unifiedImport.feature.${feature}`)}
            selection={
              onToggleFeature
                ? {
                    id: `health-data-feature-${feature}`,
                    checked: selected.includes(feature),
                    disabled: selectionDisabled,
                    onPress: () => {
                      onToggleFeature(feature);
                    },
                  }
                : undefined
            }
          />
        ))}
        <SettingsCalendarSyncSection
          sync={calendar}
          mode="recent"
          last
          explicitBusy={calendarBusy}
        />
      </View>
      <View testID="settings-health-sync-footer" style={styles.footer}>
        <Text
          accessibilityLiveRegion="polite"
          accessibilityRole={loadFailed ? 'alert' : undefined}
          style={styles.note}
          testID="settings-sync-status-message"
        >
          {message}
        </Text>
        {snapshot ? (
          <Text style={styles.note} testID="settings-sync-status-updated-at">
            {t('settings.syncStatus.savedCheckpointAt', {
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
      </View>
      {selectionNotice}
      <AppButton
        busy={retryBusy}
        disabled={retryDisabled}
        onPress={onRetry}
        testID="settings-sync-retry"
        title={t(
          retryBusy
            ? 'settings.syncStatus.retrying'
            : 'settings.syncStatus.title',
        )}
      />
    </SettingsSubsection>
  );
}

const styles = StyleSheet.create({
  footer: { gap: appSpacing.xs },
  note: { fontSize: appFontSizes.subhead, color: appColors.secondary },
});
