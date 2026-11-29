import { useCallback, useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { AppState } from 'react-native';
import {
  createOverviewHeartGeneration,
  type OverviewHeartWorkoutSnapshot,
} from './overviewHeartGeneration';
import {
  subscribeOverviewHeartImports,
  useOverviewProtectedParentActivity,
} from './overviewHeartSourceLifecycle';
import { armOverviewMetricDayBoundary } from './overviewForegroundReadPolicy';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import {
  loadSelectedOverviewSnapshot,
  type SelectedOverviewSnapshot,
} from './selectedOverviewSnapshot';
import {
  defaultOverviewMetrics,
  saveOverviewMetricSelection,
  type OverviewMetric,
  type OverviewMetricChoice,
} from './metricSelection';
import type { OverviewMetricProjection } from './metricProjection';
type SecureDatabase = typeof import('../../storage/secureDatabase');
declare const require: (path: '../../storage/secureDatabase') => SecureDatabase;
const discardedReadRetryDelays = [100, 300] as const;
/** Reads encrypted local data on entry; selecting metrics never invokes permission or synchronization flows. */
export function useOverviewMetrics() {
  const focused = useIsFocused();
  const [selection, setSelection] = useState<readonly OverviewMetricChoice[]>(
    defaultOverviewMetrics,
  );
  const [metrics, setMetrics] = useState<
    Partial<Record<OverviewMetric, OverviewMetricProjection>>
  >({});
  const [quantityTruncated, setQuantityTruncated] = useState(false);
  const [heart, setHeart] = useState<OverviewHeartWorkoutSnapshot>();
  const activeRead = useRef<AbortController | undefined>(undefined);
  const heartReceipt = useRef<OverviewHeartWorkoutSnapshot | undefined>(
    undefined,
  );
  const [state, setState] = useState<
    'loading' | 'ready' | 'refreshing' | 'stale' | 'failed'
  >('loading');
  const [attempt, setAttempt] = useState(0);
  const [protectedDataLocked, setProtectedDataLocked] = useState(false);
  const selectionGeneration = useRef(0);
  const loadGeneration = useRef(0);
  const hasSnapshot = useRef(false);
  const reads = useRef(0);
  const workoutRefreshPending = useRef(false);
  const workoutFocus = useRef(false);
  const deferredRead = useRef<number | undefined>(undefined);
  const retry = useCallback(() => {
    loadGeneration.current += 1;
    setAttempt(value => value + 1);
  }, []);
  const clearSnapshot = useCallback(() => {
    // No previously presented measurements survive this invalidation.
    hasSnapshot.current = false;
    activeRead.current?.abort();
    heartReceipt.current?.retire();
    heartReceipt.current = undefined;
    setHeart(undefined);
    setMetrics({});
    setQuantityTruncated(false);
    setState('loading');
  }, []);
  const reportUnavailable = useCallback(() => setState('failed'), []);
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
    reportUnavailable,
    setProtectedDataLocked,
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
    const publish = (
      nextSelection: readonly OverviewMetricChoice[],
      nextMetrics: SelectedOverviewSnapshot['chart'],
    ) => {
      if (!current()) return;
      const selectionIsCurrent =
        selectionReadGeneration === selectionGeneration.current;
      if (selectionIsCurrent) setSelection(nextSelection);
      setMetrics(nextMetrics.metrics);
      setQuantityTruncated(nextMetrics.quantityTruncated);
      hasSnapshot.current = true;
      setState('ready');
      heartRead.acceptOrdinary(nextSelection.includes('heartRate'));
      if (!nextSelection.includes('heartRate')) setHeart(undefined);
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
          ({ selection: isolatedSelection, chart }) =>
            publish(isolatedSelection, chart),
        );
        if (result === 'published' || controller.signal.aborted)
          return await publishHeart;
        if (result === 'discarded' || discardRetries > 0) {
          // A revoked or changed snapshot must not leave older values visible.
          if (!current()) return;
          hasSnapshot.current = false;
          setHeart(undefined);
          setMetrics({});
          setQuantityTruncated(false);
          const delay = discardedReadRetryDelays[discardRetries];
          if (delay === undefined) {
            controller.abort();
            setState('failed');
          } else {
            setState('loading');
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
        publish(snapshot.selection, snapshot.chart);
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
  }, [focused, protectedDataLocked, attempt, retry]);
  const save = useCallback(async (next: readonly OverviewMetricChoice[]) => {
    const storage = require('../../storage/secureDatabase');
    await saveOverviewMetricSelection(await storage.openLocalStorage(), next);
    selectionGeneration.current += 1;
    setSelection(next);
  }, []);
  return {
    selection,
    metrics,
    quantityTruncated,
    state,
    ...(heart ? { heart } : {}),
    retry,
    save,
  };
}
