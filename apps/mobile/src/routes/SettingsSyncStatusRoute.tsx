import { settingsPageStyles } from '../layout/settingsPagePresentation';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, View } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { HealthKitAutoSyncResult } from '../healthkit/autoSync';
import {
  loadLocalHealthKitAutoSyncSelection,
  loadLocalHealthKitAutoSyncStatus,
  syncLocalPreviouslyRequestedHealthKit,
} from '../healthkit/autoSyncLocal';
import { AppButton } from '../layout/AppButton';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { t } from '../i18n';
import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { useNavigationLeaveStateRegistration } from '../navigation';
import type { CalendarAutoSyncActions } from '../calendar/useCalendarAutoSync';
import {
  SettingsSyncStatusHealthPanel,
  SettingsSyncStatusRecoveryPanel,
} from './SettingsSyncStatusPanels';
import { appSpacing } from '../layout/appSpacing';
import { HEALTHKIT_SYNC_SCREEN_WAIT_MS } from '../healthkit/syncProgress';
import { SettingsRecentSyncList } from './SettingsRecentSyncList';
import { useSettingsHealthSyncWait } from './useSettingsHealthSyncWait';
import { useSettingsManualSync } from './useSettingsManualSync';

type AutoSyncSnapshot = Awaited<
  ReturnType<typeof loadLocalHealthKitAutoSyncStatus>
>;

/** Shows aggregate sync recovery state without exposing HealthKit records or grant state. */
export function SettingsSyncStatusRoute({
  embedded = false,
  loadSelection = loadLocalHealthKitAutoSyncSelection,
  loadStatus = loadLocalHealthKitAutoSyncStatus,
  retrySync = () => syncLocalPreviouslyRequestedHealthKit('manual'),
  calendarSync,
  waitBoundMs = HEALTHKIT_SYNC_SCREEN_WAIT_MS,
}: {
  readonly embedded?: boolean;
  readonly loadSelection?: () => Promise<readonly HealthKitAutoSyncFeature[]>;
  readonly loadStatus?: () => Promise<AutoSyncSnapshot>;
  readonly retrySync?: () => Promise<HealthKitAutoSyncResult>;
  readonly calendarSync: CalendarAutoSyncActions;
  readonly waitBoundMs?: number;
}) {
  const inset = useNavigationContentInset();
  // This page owns the scroll viewport; the panels retain their readable inset.
  const edge = useNavigationEdgeVerticalScroll({
    trailingPadding: inset.paddingRight,
  });
  const [selected, setSelected] = useState<readonly HealthKitAutoSyncFeature[]>(
    [],
  );
  const [snapshot, setSnapshot] = useState<AutoSyncSnapshot>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadRevision, setLoadRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoadFailed(false);
    Promise.all([loadSelection(), loadStatus()])
      .then(([features, status]) => {
        if (!active) return;
        setSelected(features);
        setSnapshot(status);
        setLoaded(true);
      })
      .catch(() => active && setLoadFailed(true));
    return () => {
      active = false;
    };
  }, [loadSelection, loadStatus, loadRevision]);

  const sync = useSettingsHealthSyncWait({
    retrySync,
    loadStatus,
    waitBoundMs,
    onSnapshot: setSnapshot,
    onRunSettled: () => setLoadRevision(value => value + 1),
  });
  // Only this screen's own bounded wait holds navigation; the run outlives it.
  const retrying = sync.retrying;

  useNavigationLeaveStateRegistration({
    canLeave: !retrying,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: retrying,
    revision: retrying ? 1 : 0,
    inputRevision: retrying ? 1 : 0,
  });

  const message = !loaded
    ? t(
        loadFailed
          ? 'settings.syncStatus.loadError'
          : 'settings.healthData.loading',
      )
    : selected.length === 0
      ? t('settings.syncStatus.noSelection')
      : sync.continuing
        ? t('settings.syncStatus.continuing')
        : sync.busy
          ? t(
              sync.progress.phase === 'preparing'
                ? 'settings.syncStatus.preparing'
                : 'settings.syncStatus.inProgress',
            )
          : sync.outcome
            ? t(`settings.syncStatus.${sync.outcome}`)
            : snapshot
              ? t(`settings.syncStatus.${snapshot.status}`)
              : t('settings.syncStatus.noResult');

  // iOS ignores accessibilityLiveRegion, so the bound and the result are spoken once.
  const announcement = sync.continuing
    ? message
    : sync.outcome && !sync.busy
      ? t(`settings.syncStatus.${sync.outcome}`)
      : null;
  useEffect(() => {
    if (announcement) AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  const canRunHealth =
    loaded &&
    selected.length > 0 &&
    !sync.busy &&
    !sync.continuing &&
    sync.progress.phase === 'idle';
  const manual = useSettingsManualSync({
    calendar: calendarSync,
    runHealth: !loadFailed && canRunHealth ? sync.retry : undefined,
    recoverHealthStatus: loadFailed
      ? () => setLoadRevision(value => value + 1)
      : undefined,
  });

  // A returned successful attempt is authoritative even if its checkpoint is unreadable.
  if (embedded)
    return (
      <SettingsRecentSyncList
        calendar={calendarSync}
        calendarBusy={manual.calendarBusy}
        message={message}
        selected={selected}
        snapshot={sync.readbackFailed ? null : snapshot}
        healthState={
          sync.progress.phase !== 'idle' || sync.busy || sync.continuing
            ? 'running'
            : sync.outcome === 'complete'
              ? 'complete'
              : loadFailed ||
                  sync.readbackFailed ||
                  sync.outcome === 'retryable'
                ? 'retryable'
                : sync.outcome || !loaded || selected.length === 0
                  ? 'pending'
                  : (snapshot?.status ?? 'pending')
        }
        progress={sync.progress}
        readbackFailed={sync.readbackFailed}
        loadFailed={loadFailed}
        onRetry={() => {
          manual.run();
        }}
        retryDisabled={manual.disabled}
        retryBusy={manual.busy}
      />
    );

  return (
    <ScrollView
      {...edge.indicatorProps}
      contentContainerStyle={[styles.container, inset, edge.contentStyle]}
      style={[styles.scroll, edge.scrollViewStyle]}
      testID="settings-sync-status-scroll"
    >
      <AdaptiveColumns
        primary={
          <View style={styles.pageSections} testID="settings-sync-status-page">
            <SettingsSyncStatusHealthPanel
              attemptedFeatures={sync.attemptedFeatures}
              calendarSync={calendarSync}
              loadFailed={loadFailed}
              message={message}
              progress={sync.progress}
              retryReadbackFailed={sync.readbackFailed}
              selected={selected}
              snapshot={snapshot}
            />
            {loadFailed ? (
              <AppButton
                onPress={() => setLoadRevision(value => value + 1)}
                title={t('appointments.retry')}
                testID="health-data-status-retry"
                variant="secondary"
              />
            ) : null}
            <SettingsSyncStatusRecoveryPanel
              hasSelection={selected.length > 0}
              loaded={loaded}
              onRetry={() => {
                if (selected.length > 0) sync.retry();
              }}
              retrying={sync.busy}
            />
          </View>
        }
        testID="settings-sync-status-layout"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  pageSections: { ...settingsPageStyles.inset, gap: appSpacing.lg },
  container: {
    flexGrow: 1,
  },
});
