import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { AppState } from 'react-native';
import { createOverviewHeartGeneration } from './overviewHeartGeneration';
import { subscribeOverviewHeartImports } from './overviewHeartSourceLifecycle';
import { useOverviewProtectedParentActivity } from './useOverviewProtectedParentActivity';
import { useOverviewDisplayState } from './useOverviewDisplayState';
import { armOverviewMetricDayBoundary } from './overviewForegroundReadPolicy';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { loadSelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import {
  saveOverviewMetricSelection,
  type OverviewMetricChoice,
} from './metricSelection';
type SecureDatabase = typeof import('../../storage/secureDatabase');
declare const require: (path: '../../storage/secureDatabase') => SecureDatabase;
const discardedReadRetryDelays = [100, 300] as const;
/** Reads encrypted local data on entry; selecting metrics never invokes permission or synchronization flows. */
export function useOverviewMetrics() {
  const routeFocused = useIsFocused();
  const dashboardVisible = useContext(ConversationOverviewVisibility);
  const focused = routeFocused && dashboardVisible;
  const activeRead = useRef<AbortController | undefined>(undefined);
  const {
    selection,
    widgets,
    setSelection,
    metrics,
    quantityTruncated,
    heart,
    setHeart,
    heartReceipt,
    state,
    setState,
    selectionGeneration,
    hasSnapshot,
    publishChart,
    clearSnapshot,
    discardOrdinaryChart,
    reportUnavailable,
    retireWorkout,
    publishWorkout,
    readOrdinary,
  } = useOverviewDisplayState(activeRead);
  const [attempt, setAttempt] = useState(0);
  const [protectedDataLocked, setProtectedDataLocked] = useState(false);
  const loadGeneration = useRef(0);
  const reads = useRef(0);
  const startupProtection = useRef({ generation: -1, woke: false });
  const workoutRefreshPending = useRef(false);
  const workoutFocus = useRef(false);
  const deferredRead = useRef<number | undefined>(undefined);
  const retry = useCallback(() => {
    loadGeneration.current += 1;
    setAttempt(value => value + 1);
  }, []);
  const invalidateSnapshot = useCallback(() => {
    clearSnapshot();
    retry();
  }, [clearSnapshot, retry]);
  useEffect(() => {
    const unsubscribeClear = subscribeLocalDataClear(invalidateSnapshot);
    const unsubscribeSourceDeletion =
      subscribeLocalSourceDeletion(invalidateSnapshot);
    return () => {
      unsubscribeClear();
      unsubscribeSourceDeletion();
    };
  }, [invalidateSnapshot]);
  useOverviewProtectedParentActivity({
    focused,
    protectedDataLocked,
    loadGeneration,
    activeRead,
    heartReceipt,
    deferredRead,
    retry,
    clearSnapshot,
    readOrdinary,
    retireWorkout,
    publishWorkout,
    reportUnavailable,
    setProtectedDataLocked,
    startupProtection,
  });
  useEffect(
    () =>
      subscribeOverviewHeartImports({
        focused,
        protectedDataLocked,
        isForeground: () => AppState.currentState === 'active',
        retry,
        refs: {
          workoutFocus,
          workoutRefreshPending,
          reads,
          activeRead,
          loadGeneration,
          deferredRead,
        },
      }),
    [focused, protectedDataLocked, retry],
  );
  useEffect(
    () => (focused ? armOverviewMetricDayBoundary(retry) : undefined),
    [focused, attempt, retry],
  );
  useEffect(() => {
    if (!focused || protectedDataLocked) return;
    if (/^(inactive|background)$/.test(AppState.currentState ?? '')) {
      deferredRead.current ??= 0;
      return;
    }
    const resumeAttempt = deferredRead.current ?? 0;
    deferredRead.current = undefined;
    let active = true;
    const controller = (activeRead.current = new AbortController());
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const selectionReadGeneration = selectionGeneration.current;
    const currentLoadGeneration = loadGeneration.current;
    setState(hasSnapshot.current ? 'refreshing' : 'loading');
    const current = () =>
      active &&
      !controller.signal.aborted &&
      currentLoadGeneration === loadGeneration.current;
    const heartRead = createOverviewHeartGeneration(controller.signal, current);
    const publish = (snapshot: Parameters<typeof publishChart>[0]) => {
      if (!current()) return;
      startupProtection.current = { generation: -1, woke: false };
      publishChart(snapshot, selectionReadGeneration);
      heartRead.acceptOrdinary(snapshot.selection.includes('heartRate'));
      if (!snapshot.selection.includes('heartRate')) setHeart(undefined);
    };
    const publishHeart = heartRead.settled.then(snapshot => {
      if (!snapshot || !current()) return;
      heartReceipt.current = snapshot;
      setHeart(snapshot);
    });
    const load = async (discardRetries: number) => {
      if (!current()) return;
      reads.current++;
      try {
        const storage = require('../../storage/secureDatabase');
        const result = await storage.readIsolatedOverview?.(
          heartRead.now,
          controller.signal,
          publish,
          () => {
            if (current() && !hasSnapshot.current)
              startupProtection.current.generation = currentLoadGeneration;
          },
        );
        if (result === 'published' || controller.signal.aborted)
          return await publishHeart;
        if (result === 'discarded' || discardRetries > 0) {
          if (!current()) return;
          const delay = discardedReadRetryDelays[discardRetries];
          if (delay === undefined) {
            clearSnapshot(false);
            controller.abort();
            setState('failed');
          } else {
            discardOrdinaryChart();
            retryTimer = setTimeout(() => {
              if (
                AppState.currentState !== 'inactive' &&
                AppState.currentState !== 'background'
              )
                load(discardRetries + 1);
              else if (current()) deferredRead.current = discardRetries + 1;
            }, delay);
          }
          return;
        }
        if (!current()) return;
        const database = await storage.openLocalAgentMemoryDatabase();
        const snapshot = await loadSelectedOverviewSnapshot(
          database,
          heartRead.now,
          controller.signal,
        );
        publish(snapshot);
        await publishHeart;
      } catch {
        if (current()) {
          controller.abort();
          setState(hasSnapshot.current ? 'stale' : 'failed');
        }
      } finally {
        reads.current--;
        if (
          (hasSnapshot.current || controller.signal.aborted) &&
          activeRead.current === controller
        )
          activeRead.current = undefined;
        if (reads.current === 0 && workoutRefreshPending.current) {
          workoutRefreshPending.current = false;
          if (workoutFocus.current) {
            if (AppState.currentState === 'active') retry();
            else deferredRead.current ??= 0;
          }
        }
      }
    };
    Promise.resolve().then(() => load(resumeAttempt));
    return () => {
      active = false;
      clearTimeout(retryTimer);
      controller.abort();
      if (activeRead.current === controller) activeRead.current = undefined;
    };
  }, [
    focused,
    protectedDataLocked,
    attempt,
    retry,
    publishChart,
    clearSnapshot,
    setHeart,
    setState,
    selectionGeneration,
    hasSnapshot,
    heartReceipt,
    discardOrdinaryChart,
  ]);
  const save = useCallback(
    async (next: readonly OverviewMetricChoice[]) => {
      const storage = require('../../storage/secureDatabase');
      await saveOverviewMetricSelection(await storage.openLocalStorage(), next);
      selectionGeneration.current += 1;
      setSelection(next);
    },
    [selectionGeneration, setSelection],
  );
  return {
    selection,
    ...(widgets ? { widgets } : {}),
    metrics,
    quantityTruncated,
    state,
    ...(heart ? { heart } : {}),
    retry,
    save,
  };
}
