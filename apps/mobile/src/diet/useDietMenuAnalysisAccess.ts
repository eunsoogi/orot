import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { createMealMenuAnalysisAccess } from './mealMenuAnalysisAccess';

const AWAY: readonly string[] = ['inactive', 'background', 'extension'];

/**
 * Follows app switches and locks for the analysis screen. A running analysis only
 * pauses; `onLeave` is for a consent tap, which must not take effect after the return.
 */
export function useDietMenuAnalysisAccess(onLeave: () => void) {
  const [protection] = useState(createNativeProtectedDataWitness);
  const [state] = useState(() =>
    createMealMenuAnalysisAccess({
      away: () => AWAY.includes(AppState.currentState ?? ''),
      background: () => AppState.currentState === 'background',
      readable: async () => (await protection?.readAvailability()) ?? null,
    }),
  );
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(() => {
    const stop = protection?.subscribeToLoss(
      () => {
        state.lockChanged(true);
        leave.current();
      },
      () => state.lockChanged(false),
    );
    const subscription = subscribeToAppStateChanges(next => {
      state.phaseChanged();
      if (next !== 'active') leave.current();
    });
    return () => {
      subscription.remove();
      stop?.();
    };
  }, [protection, state]);
  return { access: state.access, protection };
}
