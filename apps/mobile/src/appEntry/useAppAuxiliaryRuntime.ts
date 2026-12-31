import { useEffect } from 'react';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { useAppRuntimeActive } from './AppRuntimeActivation';
import { useCarriedSummaryRuns } from '../carriedSummary/useCarriedSummaryRuns';
import { useRecapRecovery } from '../transcription/useRecapRecovery';
import { prepareBackupSupport } from '../backup/backupSupport';
import { useICloudBackup } from '../backup/useICloudBackup';
import { useCalendarAutoSync } from '../calendar/useCalendarAutoSync';
import { useCalendarAccessRecord } from '../calendar/useCalendarAccessRecord';
import type { CalendarBridge } from '../calendar/types';
import { syncLocalPreviouslyRequestedHealthKit } from '../healthkit/autoSyncLocal';
import { observeForegroundWorkoutChanges } from '../healthkit/foregroundWorkoutObservation';
import {
  indexStepEnds,
  observeHealthQuantityDayFill,
} from '../healthEvidence/healthContext/quantityDayFillStartup';

/** Runs independently from the retained chart/read route; no synchronization
 * or recovery starts until the startup presentation permits runtime work. */
export function useAppAuxiliaryRuntime(
  consent: ExecutionConsentPort,
  calendarBridge: CalendarBridge,
) {
  const active = useAppRuntimeActive();
  useRecapRecovery(consent, active);
  useCarriedSummaryRuns(consent, active);
  const calendarSync = useCalendarAutoSync(calendarBridge, active);
  useCalendarAccessRecord(calendarSync.access, active, calendarBridge);
  useICloudBackup(active);
  useEffect(
    () => (active ? observeHealthQuantityDayFill(indexStepEnds) : undefined),
    [active],
  );
  // Prepare existing imports after first display, even if no AI tool is used.
  useEffect(
    () => (active ? observeHealthQuantityDayFill() : undefined),
    [active],
  );
  useEffect(() => {
    if (!active) return;
    // Keeps the file protection and backup attributes migrated at launch
    // (Q8); its result is not shown.
    prepareBackupSupport().catch(() => undefined);
    // Scan saved import preferences once at startup. Committed changes and
    // manual sync have their own entry points.
    syncLocalPreviouslyRequestedHealthKit();
  }, [active]);
  useEffect(
    () => (active ? observeForegroundWorkoutChanges() : undefined),
    [active],
  );
  return { calendarSync };
}
