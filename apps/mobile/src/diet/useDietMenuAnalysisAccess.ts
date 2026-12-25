import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { createMealMenuAnalysisAccess } from './mealMenuAnalysisAccess';

const AWAY: readonly string[] = ['inactive', 'background', 'extension'];

/** Follows app switches and locks for the analysis screen; they only pause its work. */
export function useDietMenuAnalysisAccess() {
  const [protection] = useState(createNativeProtectedDataWitness);
  const [state] = useState(() =>
    createMealMenuAnalysisAccess({
      away: () => AWAY.includes(AppState.currentState ?? ''),
      background: () => AppState.currentState === 'background',
      readable: async () => (await protection?.readAvailability()) ?? null,
    }),
  );
  useEffect(() => {
    const stop = protection?.subscribeToLoss(
      () => state.lockChanged(true),
      () => state.lockChanged(false),
    );
    const subscription = subscribeToAppStateChanges(() => state.phaseChanged());
    return () => {
      subscription.remove();
      stop?.();
    };
  }, [protection, state]);
  return state.access;
}
