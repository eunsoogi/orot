import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { HealthKitAutoSyncResult } from '../healthkit/autoSync';
import {
  saveLocalHealthKitAutoSyncSelection,
  requestAndSyncLocalHealthKit,
  loadLocalHealthKitAutoSyncSelection,
  loadLocalHealthKitAutoSyncStatus,
  syncLocalPreviouslyRequestedHealthKit,
} from '../healthkit/autoSyncLocal';
import type {
  SettingsHealthSyncRequest,
  SettingsHealthSyncResult,
} from '../healthkit/autoSyncLocal';
import type { HealthKitAutoSyncNotice } from '../healthkit/autoSyncSettings';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { useRetainedRouteDataAccess } from '../navigation/useRetainedRouteDataAccess';
import { SettingsStandaloneSyncStatus } from './SettingsStandaloneSyncStatus';
import { SettingsHealthSelectionNotice } from './SettingsHealthSelectionNotice';
import { useSettingsHealthSelection } from './useSettingsHealthSelection';
import { t } from '../i18n';
import { useNavigationLeaveStateRegistration } from '../navigation';
import type { CalendarAutoSyncActions } from '../calendar/useCalendarAutoSync';
import { HEALTHKIT_SYNC_SCREEN_WAIT_MS } from '../healthkit/syncProgress';
import { SettingsRecentSyncList } from './SettingsRecentSyncList';
import { useSettingsHealthSyncWait } from './useSettingsHealthSyncWait';
import { useSettingsManualSync } from './useSettingsManualSync';
const noop = () => {};
type AutoSyncSnapshot = Awaited<
  ReturnType<typeof loadLocalHealthKitAutoSyncStatus>
>;
/** Shows aggregate sync recovery state without exposing HealthKit records or grant state. */
export function SettingsSyncStatusRoute({
  embedded = false,
  loadSelection = loadLocalHealthKitAutoSyncSelection,
  saveSelection = saveLocalHealthKitAutoSyncSelection,
  requestSync = requestAndSyncLocalHealthKit,
  ownership,
  loadStatus = loadLocalHealthKitAutoSyncStatus,
  retrySync,
  calendarSync,
  waitBoundMs = HEALTHKIT_SYNC_SCREEN_WAIT_MS,
}: {
  readonly embedded?: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly requestSync?: (
    request: SettingsHealthSyncRequest,
  ) => Promise<SettingsHealthSyncResult>;
  readonly loadSelection?: () => Promise<readonly HealthKitAutoSyncFeature[]>;
  readonly saveSelection?: (
    features: readonly HealthKitAutoSyncFeature[],
    onSelectionCommitted: () => void,
    canStart: () => boolean,
  ) => Promise<HealthKitAutoSyncNotice>;
  readonly loadStatus?: () => Promise<AutoSyncSnapshot>;
  readonly retrySync?: () => Promise<HealthKitAutoSyncResult>;
  readonly calendarSync: CalendarAutoSyncActions;
  readonly waitBoundMs?: number;
}) {
  const [selected, setSelected] = useState<readonly HealthKitAutoSyncFeature[]>(
    [],
  );
  const [snapshot, setSnapshot] = useState<AutoSyncSnapshot>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadRevision, setLoadRevision] = useState(0);
  const reload = useCallback(() => setLoadRevision(value => value + 1), []);
  const invalidateSelection = useCallback(() => {
    setLoaded(false);
    reload();
  }, [reload]);
  const access = useRetainedRouteDataAccess(
    true,
    ownership,
    invalidateSelection,
    noop,
    () => loaded,
    undefined,
    true,
    noop,
  );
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
    retrySync: (onAuthorizationSettled, canStart, awaitPermissionDismissal) => {
      if (embedded && onAuthorizationSettled && canStart && !retrySync)
        return requestSync({
          canStart,
          canContinue: awaitPermissionDismissal,
          onAuthorizationSettled,
        });
      onAuthorizationSettled?.();
      return retrySync?.() ?? syncLocalPreviouslyRequestedHealthKit('manual');
    },
    loadStatus,
    waitBoundMs,
    onSnapshot: setSnapshot,
    onRunSettled: reload,
  });
  // Only this screen's own bounded wait holds navigation; the run outlives it.
  const retrying = sync.retrying;
  const healthIdle =
    loaded &&
    !loadFailed &&
    !sync.busy &&
    !sync.continuing &&
    sync.progress.phase === 'idle';
  const healthSelection = useSettingsHealthSelection({
    enabled: embedded && healthIdle,
    selected,
    canAct: access.canActForCurrentRender,
    saveSelection,
    onSelectionCommitted: setSelected,
  });
  useNavigationLeaveStateRegistration({
    canLeave: !retrying && !healthSelection.committing,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: retrying,
    revision: retrying || healthSelection.committing ? 1 : 0,
    inputRevision: retrying || healthSelection.committing ? 1 : 0,
  });
  const aggregateStatus = sync.outcome ?? snapshot?.status;
  // A historical aggregate success cannot contradict a selected category's
  // observed failure in the same list. Calendar has its own independent state.
  const resultStatus =
    embedded &&
    aggregateStatus === 'complete' &&
    sync.progress.phase === 'idle' &&
    sync.progress.features.some(
      item => item.state === 'retryable' && selected.includes(item.feature),
    )
      ? 'retryable'
      : aggregateStatus;
  const resultMessage = resultStatus
    ? t(
        embedded && resultStatus === 'complete'
          ? 'settings.syncStatus.healthFooterComplete'
          : `settings.syncStatus.${resultStatus}`,
      )
    : null;
  const running = sync.busy || (embedded && sync.progress.phase !== 'idle');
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
        : running
          ? t(
              sync.progress.phase === 'preparing'
                ? 'settings.syncStatus.preparing'
                : 'settings.syncStatus.inProgress',
            )
          : (resultMessage ?? t('settings.syncStatus.noResult'));

  // iOS ignores accessibilityLiveRegion, so the bound and the result are spoken once.
  const announcement = sync.continuing
    ? message
    : sync.outcome && !running
      ? resultMessage
      : null;
  useEffect(() => {
    if (announcement) AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  const canRunHealth =
    healthIdle && !healthSelection.saving && selected.length > 0;
  const manual = useSettingsManualSync({
    calendar: calendarSync,
    canDispatch: access.canActForCurrentRender,
    canContinue: access.canAct,
    ownership,
    runHealth: canRunHealth
      ? (settled, awaitDismissal) =>
          sync.retry(settled, access.canActForCurrentRender, awaitDismissal)
      : undefined,
    recoverHealthStatus: loadFailed ? reload : undefined,
  });

  // A returned successful attempt is authoritative even if its checkpoint is unreadable.
  if (embedded)
    return (
      <SettingsRecentSyncList
        onToggleFeature={healthSelection.toggle}
        selectionDisabled={!healthIdle || healthSelection.saving || manual.busy}
        selectionNotice={
          <SettingsHealthSelectionNotice
            notice={
              healthSelection.notice ??
              (sync.authorizationFailure
                ? {
                    status: 'retryable',
                    authorizationFailure: sync.authorizationFailure,
                  }
                : null)
            }
          />
        }
        calendar={calendarSync}
        calendarBusy={manual.calendarBusy}
        message={message}
        selected={selected}
        snapshot={sync.readbackFailed ? null : snapshot}
        progress={sync.progress}
        readbackFailed={sync.readbackFailed}
        loadFailed={loadFailed}
        onRetry={() => {
          manual.run();
        }}
        retryDisabled={manual.disabled || healthSelection.saving}
        retryBusy={manual.busy}
      />
    );

  return (
    <SettingsStandaloneSyncStatus
      attemptedFeatures={sync.attemptedFeatures}
      calendarSync={calendarSync}
      loadFailed={loadFailed}
      loaded={loaded}
      message={message}
      progress={sync.progress}
      reload={reload}
      retryReadbackFailed={sync.readbackFailed}
      selected={selected}
      snapshot={snapshot}
      sync={sync}
    />
  );
}
