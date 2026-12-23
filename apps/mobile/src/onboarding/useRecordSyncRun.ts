import { useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import { t } from '../i18n';
import { NavigationMotionContext } from '../navigation/NavigationMotionContext';
import type { RecordSyncOnboardingVariant } from './firstRunOnboardingPlan';
import { useRecordSyncAnnouncements } from './recordSyncAnnouncements';
import {
  authorizeRecordSyncSelection,
  type RecordSyncScreenPort,
  type SelectPhase,
  type SyncProgressViewState,
} from './recordSyncAuthorization';
import { startRecordSyncTracker } from './recordSyncTracker';

export type {
  ProgressStage,
  RecordSyncScreenPort,
  SelectPhase,
  SyncProgressViewState,
} from './recordSyncAuthorization';

/**
 * Coordinates sequential OS authorization (HealthKit then EventKit) and
 * tracks real initial sync units from the shared HealthKit progress stream
 * and shared Calendar controller. Leaving early marks onboarding done without
 * cancelling background sync.
 */
export function useRecordSyncRun({
  port,
  variant,
  onDone,
}: {
  readonly port: RecordSyncScreenPort;
  readonly variant: RecordSyncOnboardingVariant;
  readonly onDone: () => void;
}) {
  const reduceMotion = useContext(NavigationMotionContext);
  const [selectPhase, setSelectPhase] = useState<SelectPhase>({
    status: 'idle',
  });
  const [progress, setProgress] = useState<SyncProgressViewState | null>(null);
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const finished = useRef(false);
  const runId = useRef(0);
  const cleanupRun = useRef<(() => void) | null>(null);
  const lastRunTarget = useRef<{
    health: readonly HealthKitAutoSyncFeature[];
    calendar: boolean;
  }>({ health: [], calendar: false });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cleanupRun.current?.();
      cleanupRun.current = null;
    };
  }, []);

  const selectError =
    selectPhase.status === 'saveFailed'
      ? t('onboarding.sync.saveFailed')
      : selectPhase.status === 'retryable'
        ? t('onboarding.sync.retryable')
        : '';
  useEffect(() => {
    if (selectError) AccessibilityInfo.announceForAccessibility(selectError);
  }, [selectError]);

  useRecordSyncAnnouncements(progress);

  const completeAndEnter = () => {
    if (finished.current) return;
    finished.current = true;
    cleanupRun.current?.();
    cleanupRun.current = null;
    const writes: Promise<void>[] = [];
    if (variant !== 'calendarOnly') {
      writes.push(port.writeMark('completed').catch(() => {}));
    }
    if (variant !== 'healthOnly') {
      writes.push(port.writeCalendarMark('completed').catch(() => {}));
    }
    Promise.allSettled(writes).finally(() => {
      onDone();
    });
  };

  async function enable(
    selectedHealth: readonly HealthKitAutoSyncFeature[],
    wantsCalendar: boolean,
  ) {
    if (
      inFlight.current ||
      finished.current ||
      (selectedHealth.length === 0 && !wantsCalendar)
    ) {
      return;
    }
    inFlight.current = true;
    setSelectPhase({ status: 'saving' });
    AccessibilityInfo.announceForAccessibility(
      t('onboarding.sync.savingAnnouncement'),
    );

    const auth = await authorizeRecordSyncSelection({
      port,
      selectedHealth,
      wantsCalendar,
      isAlive: () => mounted.current && !finished.current,
    });
    if (auth.kind === 'aborted') return;
    if (auth.kind === 'failed') {
      inFlight.current = false;
      setSelectPhase(auth.phase);
      return;
    }

    const total = selectedHealth.length + (auth.calendarTracked ? 1 : 0);
    if (total === 0) {
      completeAndEnter();
      return;
    }

    lastRunTarget.current = {
      health: selectedHealth,
      calendar: auth.calendarTracked,
    };
    cleanupRun.current?.();
    const id = ++runId.current;
    cleanupRun.current = startRecordSyncTracker({
      attempt: id,
      port,
      healthFeatures: selectedHealth,
      healthPromise: auth.healthPromise,
      calendarTracked: auth.calendarTracked,
      initialCalendarState: auth.initialCalendarState,
      calendarPromise: auth.calendarPromise,
      reduceMotion,
      isActive: () =>
        mounted.current && !finished.current && runId.current === id,
      onProgress: setProgress,
      onComplete: completeAndEnter,
    });
  }

  function retry() {
    if (finished.current) return;
    const { health, calendar } = lastRunTarget.current;
    cleanupRun.current?.();
    const id = ++runId.current;
    cleanupRun.current = startRecordSyncTracker({
      attempt: id,
      port,
      healthFeatures: health,
      healthPromise: health.length > 0 ? port.retryHealthKitSync(health) : null,
      calendarTracked: calendar,
      initialCalendarState: calendar ? 'pending' : 'none',
      calendarPromise: calendar ? port.syncCalendarOnly() : null,
      ignoreInitialHealthProgress: true,
      reduceMotion,
      isActive: () =>
        mounted.current && !finished.current && runId.current === id,
      onProgress: setProgress,
      onComplete: completeAndEnter,
    });
  }

  function later() {
    if (inFlight.current || finished.current) return;
    inFlight.current = true;
    completeAndEnter();
  }

  return {
    selectPhase,
    selectError,
    progress,
    enable,
    retry,
    later,
    enterApp: completeAndEnter,
  };
}
