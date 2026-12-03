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
import {
  createOverviewInterruptedWorkout,
  type OverviewInterruptedWorkout,
} from './overviewInterruptedWorkout';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';
import { useOverviewHeartImports } from './overviewHeartSourceLifecycle';
import { useOverviewProtectedParentActivity } from './useOverviewProtectedParentActivity';
import { useOverviewDisplayState } from './useOverviewDisplayState';
import { createStartupOverviewProtection } from './startupOverviewProtection';
import { deferOverviewRead } from './overviewForegroundReadPolicy';
import { readStartupOrCanonicalOverview } from './startupOverviewHandoff';
type SecureDatabase = typeof import('../../storage/secureDatabase');
/** Reads encrypted local data on entry; selecting metrics never invokes permission or synchronization flows. */
export function useOverviewMetrics() {
  const { focused, visible, tabRead, readOwner, claimStartup } = useTabRead();
  const activeRead = useRef<AbortController | undefined>(undefined);
  const display = useOverviewDisplayState(activeRead, focused);
  const {
    setHeart,
    heartReceipt,
    setState,
    setChartCovered,
    selectionGeneration,
    hasSnapshot,
    publishChart,
    clearSnapshot,
    discardOrdinaryChart,
    reportUnavailable,
    retireWorkout,
    publishWorkout,
    readOrdinary,
  } = display;
  const [attempt, setAttempt] = useState(0);
  const [protectedDataLocked, setProtectedDataLocked] = useState(false);
  const readRefs = useOverviewReadRefs(activeRead);
  const { loadGeneration, reads, deferredRead } = readRefs;
  const startupProtection = useRef(createStartupOverviewProtection());
  const interruptedWorkout = useRef<OverviewInterruptedWorkout>(undefined);
  const retry = useCallback(() => {
    tabRead.current = null;
    loadGeneration.current += 1;
    setAttempt(value => value + 1);
  }, [loadGeneration, tabRead]);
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
    startupProtection: startupProtection.current,
  });
  useOverviewHeartImports(readOwner, protectedDataLocked, retry, readRefs);
  useEffect(() => {
    if (!readOwner || !visible.current || protectedDataLocked) return;
    if (deferOverviewRead()) {
      deferredRead.current ??= 0;
      return;
    }
    const resumeAttempt = deferredRead.current ?? 0;
    deferredRead.current = undefined;
    let active = true;
    tabRead.current = 'pending';
    let withheld = false;
    let accepted = false;
    const controller = (activeRead.current = new AbortController());
    const selectionStart = selectionGeneration.current;
    const currentLoadGeneration = loadGeneration.current;
    setState(hasSnapshot.current ? 'refreshing' : 'loading');
    const current = () =>
      active &&
      !controller.signal.aborted &&
      currentLoadGeneration === loadGeneration.current;
    const selectionCurrent = () =>
      current() && selectionGeneration.current === selectionStart;
    const { warm, reborrowScope } = claimStartup(controller, current, retry);
    const now = warm?.now ?? new Date();
    const mayPublish = overviewTabPublicationGate(
      now,
      visible,
      current,
      () => {
        withheld = true;
      },
      invalidateSnapshot,
    );
    const storage: SecureDatabase = require('../../storage/secureDatabase');
    let acceptCompatibility: ((selected: boolean) => void) | undefined;
    const compatibilityReady =
      typeof storage.readIsolatedOverview === 'function'
        ? undefined
        : new Promise<boolean>(resolve => {
            acceptCompatibility = resolve;
            controller.signal.addEventListener('abort', () => resolve(false), {
              once: true,
            });
          });
    const { interruption, heartRead, workoutChart, finish } =
      createOverviewInterruptedWorkout({
        signal: controller.signal,
        now,
        ...(compatibilityReady && { compatibilityReady }),
        current,
        publish: snapshot => {
          if (mayPublish()) publishWorkout(snapshot);
        },
        selectionCurrent,
        invalidate: invalidateSnapshot,
        coverChart: setChartCovered,
        decline: retireWorkout,
      });
    interruptedWorkout.current = interruption;
    const publish = (
      snapshot: Parameters<typeof publishChart>[0],
      continuity?: OverviewReadContinuity,
    ) => {
      if (!mayPublish()) {
        acceptCompatibility?.(false);
        return;
      }
      startupProtection.current.clear();
      accepted = true;
      publishChart(snapshot, selectionStart, continuity);
      const selected = snapshot.selection.includes('heartRate');
      interruption.accept(selected, continuity);
      acceptCompatibility?.(selected);
      workoutChart.ordinaryPublished(selected);
      if (!selected) setHeart(undefined);
    };
    const load = async (discardRetries: number) => {
      if (!current()) return;
      if (!visible.current) return retry();
      reads.current++;
      try {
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
          tabRead.current =
            accepted && current() && !withheld ? mayPublish : null;
          if (withheld || (!tabRead.current && !visible.current)) retry();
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
      tabRead.current = null;
      retries.cancel();
      if (interruptedWorkout.current === interruption)
        interruptedWorkout.current = undefined;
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
    tabRead,
    visible,
    retry,
    publishChart,
    clearSnapshot,
    setHeart,
    setState,
    setChartCovered,
    selectionGeneration,
    hasSnapshot,
    publishWorkout,
    retireWorkout,
    discardOrdinaryChart,
    invalidateSnapshot,
  ]);
  return {
    selection: display.selection,
    ...(display.widgets ? { widgets: display.widgets } : {}),
    metrics: display.metrics,
    ...(display.chartCovered ? { chartCovered: true } : {}),
    ...(display.stepsStatus ? { stepsStatus: display.stepsStatus } : {}),
    quantityTruncated: display.quantityTruncated,
    state: display.state,
    ...(display.heart ? { heart: display.heart } : {}),
    retry,
    save: display.save,
  };
}
