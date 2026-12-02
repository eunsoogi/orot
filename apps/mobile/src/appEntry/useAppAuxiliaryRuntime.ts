import { useEffect } from 'react';
import { AppState } from 'react-native';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { useAppRuntimeActive } from './AppRuntimeActivation';
import { useRecapRecovery } from '../transcription/useRecapRecovery';
import { useBackupPreparation } from '../backup/useBackupPreparation';
import { useCalendarAutoSync } from '../calendar/useCalendarAutoSync';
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
  const backupPreparation = useBackupPreparation(active);
  useEffect(() => {
    if (!active) return;
    let previousState = AppState.currentState;
    // Only previously approved import categories participate.
    syncLocalPreviouslyRequestedHealthKit();
    const subscription = AppState.addEventListener('change', nextState => {
      const returnedToForeground =
        (previousState === 'background' || previousState === 'inactive') &&
        nextState === 'active';
      previousState = nextState;
      if (returnedToForeground) syncLocalPreviouslyRequestedHealthKit();
    });
    return () => subscription.remove();
  }, [active]);
  useEffect(
    () => (active ? observeForegroundWorkoutChanges() : undefined),
    [active],
  );
  return { calendarSync, backupPreparation };
}
