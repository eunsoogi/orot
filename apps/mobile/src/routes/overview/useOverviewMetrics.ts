import {
  createScopedOverviewReadRetry,
  loadOverviewCompatibilityProjection,
  settleOverviewRead,
  useOverviewPresentationInvalidators,
  overviewTabPublicationGate,
  useOverviewPendingTabRead as useTabRead,
  useOverviewReadRefs,
} from './useOverviewPendingTabRead';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { createOverviewHeartGeneration } from './overviewHeartGeneration';
import { bindWorkoutChartDiscard } from './overviewWorkoutChartDiscard';
import { subscribeOverviewHeartImports } from './overviewHeartSourceLifecycle';
import { useOverviewProtectedParentActivity } from './useOverviewProtectedParentActivity';
import { useOverviewDisplayState } from './useOverviewDisplayState';
import { createStartupOverviewProtection } from './startupOverviewProtection';
import { deferOverviewRead } from './overviewForegroundReadPolicy';
import { readStartupOrCanonicalOverview } from './startupOverviewHandoff';
type SecureDatabase = typeof import('../../storage/secureDatabase');
/** Reads encrypted local data on entry; selecting metrics never invokes permission or synchronization flows. */
export function useOverviewMetrics() {
  const { focused, visible, pendingRead, readOwner, claimStartup } =
    useTabRead();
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
  const readRefs = useOverviewReadRefs(activeRead);
  const { loadGeneration, reads, deferredRead } = readRefs;
  const startupProtection = useRef(createStartupOverviewProtection());
  const retry = useCallback(() => {
    pendingRead.current = false;
    loadGeneration.current += 1;
    setAttempt(value => value + 1);
  }, [loadGeneration, pendingRead]);
  const invalidateSnapshot = useCallback(() => {
    clearSnapshot();
    retry();
  }, [clearSnapshot, retry]);
  useOverviewPresentationInvalidators(
    focused,
    attempt,
    retry,
    invalidateSnapshot,
  );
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
    startupProtection: startupProtection.current,
  });
  useEffect(
    () =>
      subscribeOverviewHeartImports({
        focused: readOwner,
        protectedDataLocked,
        isForeground: () => AppState.currentState === 'active',
        retry,
        refs: readRefs,
      }),
    [readOwner, protectedDataLocked, retry, readRefs],
  );
  useEffect(() => {
    if (!readOwner || !visible.current || protectedDataLocked) return;
    if (deferOverviewRead()) {
      deferredRead.current ??= 0;
      return;
    }
    const resumeAttempt = deferredRead.current ?? 0;
    deferredRead.current = undefined;
    let active = true;
    pendingRead.current = true;
    let withheld = false;
    const controller = (activeRead.current = new AbortController());
    const selectionReadGeneration = selectionGeneration.current;
    const currentLoadGeneration = loadGeneration.current;
    setState(hasSnapshot.current ? 'refreshing' : 'loading');
    const current = () =>
      active &&
      !controller.signal.aborted &&
      currentLoadGeneration === loadGeneration.current;
    const selectionCurrent = () =>
      current() && selectionGeneration.current === selectionReadGeneration;
    const { warm, reborrowScope } = claimStartup(controller, current, retry);
    const heartRead = createOverviewHeartGeneration(
      controller.signal,
      current,
      warm?.now,
    );
    const mayPublish = overviewTabPublicationGate(
      heartRead.now,
      visible,
      current,
      () => {
        withheld = true;
      },
      invalidateSnapshot,
    );
    const workoutChart = bindWorkoutChartDiscard({
      current: selectionCurrent,
      publish: snapshot => {
        if (mayPublish()) publishWorkout(snapshot);
      },
      decline: retireWorkout,
    });
    const publish = (snapshot: Parameters<typeof publishChart>[0]) => {
      if (!mayPublish()) {
        heartRead.acceptOrdinary(false);
        return;
      }
      startupProtection.current.clear();
      publishChart(snapshot, selectionReadGeneration);
      const selected = snapshot.selection.includes('heartRate');
      heartRead.acceptOrdinary(selected);
      workoutChart.ordinaryPublished(selected);
      if (!selected) setHeart(undefined);
    };
    const finish = workoutChart.follow(heartRead.settled);
    const load = async (discardRetries: number) => {
      if (!current()) return;
      if (!visible.current) {
        pendingRead.current = false;
        retry();
        return;
      }
      reads.current++;
      try {
        const storage: SecureDatabase = require('../../storage/secureDatabase');
        const result = await readStartupOrCanonicalOverview(
          warm,
          storage.readIsolatedOverview,
          heartRead.now,
          controller.signal,
          publish,
          startupProtection.current.observe(
            currentLoadGeneration,
            () => current() && visible.current && !hasSnapshot.current,
          ),
          () => reborrowScope(selectionCurrent),
        );
        const done = result === 'published' || controller.signal.aborted;
        if (done) return await finish();
        if (result === 'discarded' || discardRetries > 0)
          return retries.discard(discardRetries);
        if (!mayPublish()) return;
        publish(
          await loadOverviewCompatibilityProjection(
            storage.openLocalAgentMemoryDatabase,
            heartRead.now,
            controller.signal,
          ),
        );
        await finish();
      } catch {
        if (current()) {
          controller.abort();
          setState(hasSnapshot.current ? 'stale' : 'failed');
        }
      } finally {
        if (active && !retries.pending()) {
          pendingRead.current = false;
          if (withheld || !visible.current) retry();
        }
        settleOverviewRead(readRefs, controller, hasSnapshot.current, retry);
      }
    };
    const retries = createScopedOverviewReadRetry(
      current,
      deferredRead,
      load,
      () => discardOrdinaryChart(workoutChart.discard()),
      () => {
        clearSnapshot(false);
        controller.abort();
        setState('failed');
      },
    );
    Promise.resolve().then(() => load(resumeAttempt));
    return () => {
      active = false;
      pendingRead.current = false;
      retries.cancel();
      controller.abort();
      if (activeRead.current === controller) activeRead.current = undefined;
    };
  }, [
    claimStartup,
    readOwner,
    protectedDataLocked,
    attempt,
    readRefs,
    deferredRead,
    loadGeneration,
    reads,
    pendingRead,
    visible,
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
