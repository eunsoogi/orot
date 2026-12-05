import { useEffect } from 'react';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { useAppRuntimeActive } from './AppRuntimeActivation';
import { useRecapRecovery } from '../transcription/useRecapRecovery';
import { useBackupPreparation } from '../backup/useBackupPreparation';
import { useCalendarAutoSync } from '../calendar/useCalendarAutoSync';
import { useCalendarAccessRecord } from '../calendar/useCalendarAccessRecord';
import type { CalendarBridge } from '../calendar/types';
import { syncLocalPreviouslyRequestedHealthKit } from '../healthkit/autoSyncLocal';
import { observeForegroundWorkoutChanges } from '../healthkit/foregroundWorkoutObservation';

/** Runs independently from the retained chart/read route; no synchronization
 * or recovery starts until the startup presentation permits runtime work. */
export function useAppAuxiliaryRuntime(
  consent: ExecutionConsentPort,
  calendarBridge: CalendarBridge,
) {
  const active = useAppRuntimeActive();
  useRecapRecovery(consent, active);
  const calendarSync = useCalendarAutoSync(calendarBridge, active);
  useCalendarAccessRecord(calendarSync.access, active, calendarBridge);
  const backupPreparation = useBackupPreparation(active);
  useEffect(() => {
    if (!active) return;
    // Scan saved import preferences once at startup. Committed changes and
    // manual sync have their own entry points.
    syncLocalPreviouslyRequestedHealthKit();
  }, [active]);
  useEffect(
    () => (active ? observeForegroundWorkoutChanges() : undefined),
    [active],
  );
  return { calendarSync, backupPreparation };
}
