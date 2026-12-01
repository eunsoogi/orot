import {
  createOverviewInterruptedWorkout,
  type OverviewInterruptedWorkout,
} from './overviewInterruptedWorkout';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { AppState } from 'react-native';
import { useOverviewHeartImports } from './overviewHeartSourceLifecycle';
import { useOverviewProtectedParentActivity } from './useOverviewProtectedParentActivity';
import { useOverviewDisplayState } from './useOverviewDisplayState';
import {
  useOverviewMetricDayBoundary,
  deferOverviewRead,
} from './overviewForegroundReadPolicy';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { loadSelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import {
  readStartupOrCanonicalOverview,
  StartupOverviewContext,
} from './startupOverviewHandoff';
type SecureDatabase = typeof import('../../storage/secureDatabase');
declare const require: (path: '../../storage/secureDatabase') => SecureDatabase;
const discardedReadRetryDelays = [100, 300] as const;
/** Reads encrypted local data on entry; selecting metrics never invokes permission or synchronization flows. */
export function useOverviewMetrics() {
  const routeFocused = useIsFocused();
  const focused = useContext(ConversationOverviewVisibility) && routeFocused;
  const startup = useContext(StartupOverviewContext);
  const activeRead = useRef<AbortController | undefined>(undefined);
  const {
    selection,
    widgets,
    save,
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
  const interruptedWorkout = useRef<OverviewInterruptedWorkout>(undefined);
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
    const subscriptions = [
      subscribeLocalDataClear,
      subscribeLocalSourceDeletion,
    ];
    const stop = subscriptions.map(subscribe => subscribe(invalidateSnapshot));
    return () => stop.forEach(unsubscribe => unsubscribe());
  }, [invalidateSnapshot]);
  useOverviewProtectedParentActivity({
    focused,
    protectedDataLocked,
    loadGeneration,
    activeRead,
    interruptedWorkout,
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
  useOverviewHeartImports(focused, protectedDataLocked, retry, {
    workoutFocus,
    workoutRefreshPending,
    reads,
    activeRead,
    loadGeneration,
    deferredRead,
  });
  useOverviewMetricDayBoundary(focused, attempt, retry);
  useEffect(() => {
    if (!focused || protectedDataLocked) return;
    if (deferOverviewRead()) {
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
    const warm = startup?.take(controller.signal, current, retry);
    const { interruption, heartRead, workoutChart, finish } =
      createOverviewInterruptedWorkout({
        signal: controller.signal,
        now: warm?.now,
        current,
        publish: publishWorkout,
        selectionCurrent: () =>
          selectionGeneration.current === selectionReadGeneration,
        invalidate: invalidateSnapshot,
        decline: retireWorkout,
      });
    interruptedWorkout.current = interruption;
    const publish = (
      snapshot: Parameters<typeof publishChart>[0],
      continuity?: OverviewReadContinuity,
    ) => {
      if (!current()) return;
      startupProtection.current = { generation: -1, woke: false };
      publishChart(snapshot, selectionReadGeneration);
      const selected = snapshot.selection.includes('heartRate');
      interruption.accept(selected, continuity);
      heartRead.acceptOrdinary(selected);
      workoutChart.ordinaryPublished(selected);
      if (!selected) setHeart(undefined);
    };
    const load = async (discardRetries: number) => {
      if (!current()) return;
      reads.current++;
      try {
        const storage = require('../../storage/secureDatabase');
        const result = await readStartupOrCanonicalOverview(
          warm,
          storage.readIsolatedOverview,
          heartRead.now,
          controller.signal,
          publish,
          () => {
            if (current() && !hasSnapshot.current)
              startupProtection.current.generation = currentLoadGeneration;
          },
        );
        if (result === 'published' || controller.signal.aborted)
          return await finish();
        if (result === 'discarded' || discardRetries > 0) {
          if (!current()) return;
          const delay = discardedReadRetryDelays[discardRetries];
          if (delay === undefined) {
            clearSnapshot(false);
            controller.abort();
            setState('failed');
          } else {
            discardOrdinaryChart(workoutChart.discard());
            retryTimer = setTimeout(() => {
              if (!deferOverviewRead()) load(discardRetries + 1);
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
        await finish();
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
      interruptedWorkout.current = undefined;
      clearTimeout(retryTimer);
      controller.abort();
      if (activeRead.current === controller) activeRead.current = undefined;
    };
  }, [
    startup,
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
    publishWorkout,
    retireWorkout,
    discardOrdinaryChart,
    invalidateSnapshot,
  ]);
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
