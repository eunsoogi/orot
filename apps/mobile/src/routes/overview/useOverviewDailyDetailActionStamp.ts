import { useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { AppState } from 'react-native';
import type { AiFeatureFlowScreenProps } from '../../aiFeatures/integration/AiFeatureFlowScreenTypes';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import type { OverviewDailyPublication } from './overviewDailyPublication';

type Lease = NonNullable<AiFeatureFlowScreenProps['dailyDetail']>['lease'];

/**
 * Owns the active action-ticket AbortController for the native Daily Summary
 * detail screen. Route, scene, and AppState phase transitions renew action
 * tickets without discarding the already-admitted body.
 */
export function useOverviewDailyDetailActionStamp(
  lease: Lease,
  sessionId: number,
  sharedPublication: OverviewDailyPublication,
  pending: RefObject<AbortController | undefined>,
) {
  const active = useRef<AbortController | undefined>(undefined);
  const [actionStamp, setActionStamp] = useState<AbortController>();
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    let suspended = false;
    const parkActions = () => {
      pending.current?.abort();
      active.current?.abort();
      active.current = undefined;
      setActionStamp(undefined);
    };
    const wake = () => {
      parkActions();
      if (suspended || AppState.currentState !== 'active' || !lease.current()) {
        refresh();
        return;
      }
      const attempt = new AbortController();
      active.current = attempt;
      setActionStamp(attempt);
    };
    const removed = lease.subscribe(wake);
    const stopScene = sharedPublication.subscribeScene(phase => {
      suspended = phase === 'suspended';
      wake();
    });
    const epoch = sharedPublication.epoch();
    const publicationChanged = sharedPublication.subscribe(() => {
      if (sharedPublication.epoch() !== epoch) lease.retire();
      refresh();
    });
    const phase = subscribeToAppStateChanges(wake);
    wake();
    return () => {
      parkActions();
      removed();
      publicationChanged();
      stopScene();
      phase.remove();
    };
  }, [lease, pending, sessionId, sharedPublication]);
  return { active, actionStamp };
}
