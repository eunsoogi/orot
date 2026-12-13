import { createCompatibilityWorkoutGate } from './overviewHeartGeneration';
import {
  createScopedOverviewReadRetry,
  loadOverviewCompatibilityProjection,
  settleOverviewRead,
  useOverviewPresentationInvalidators,
  overviewTabPublicationGate,
  useOverviewPendingTabRead as useTabRead,
  useOverviewReadRefs,
} from './useOverviewPendingTabRead';
import { useCallback, useEffect, useRef } from 'react';
import {
  createOverviewInterruptedWorkout,
  type OverviewInterruptedWorkout,
} from './overviewInterruptedWorkout';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';
import { useOverviewHeartImports } from './overviewHeartSourceLifecycle';
import { useOverviewProtectedParentActivity } from './useOverviewProtectedParentActivity';
import { useOverviewDisplayState } from './useOverviewDisplayState';
import { createStartupOverviewProtection } from './startupOverviewProtection';
import {
  deferOverviewRead,
  settleChartWithoutWorkout as settleNoWorkout,
} from './overviewForegroundReadPolicy';
import { readStartupOrCanonicalOverview } from './startupOverviewHandoff';
import { useOverviewReadIntent } from './useOverviewReadIntent';
export function useOverviewMetrics() {
  const { focused, visible, tabRead, readOwner, claimStartup } = useTabRead();
  const activeRead = useRef<AbortController | undefined>(undefined);
  const display = useOverviewDisplayState(activeRead, focused);
  const {
    setHeart,
    setState,
    selectionGeneration,
    hasSnapshot,
    publishChart,
    clearSnapshot,
    discardOrdinaryChart,
    retireWorkout,
    publishWorkout,
  } = display;
  const readRefs = useOverviewReadRefs(activeRead);
  const { loadGeneration, deferredRead } = readRefs;
  const startupProtection = useRef(createStartupOverviewProtection());
  const interruptedWorkout = useRef<OverviewInterruptedWorkout>(undefined);
  const { attempt, retry, intent, accept } = useOverviewReadIntent(
    loadGeneration,
    tabRead,
  );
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
    loadGeneration,
    activeRead,
    interruptedWorkout,
    hasSnapshot,
    deferredRead,
    retry,
    startupProtection: startupProtection.current,
  });
  useOverviewHeartImports(readOwner, retry, readRefs);
  useEffect(() => {
    if (!readOwner || !visible.current) return;
    if (deferOverviewRead(deferredRead)) return;
    const resumeAttempt = deferredRead.current ?? 0;
    let active = true;
    deferredRead.current = undefined;
    tabRead.current = 'pending';
    let withheld = false,
      terminalFailure = false;
    const controller = (activeRead.current = new AbortController());
    const selectionStart = selectionGeneration.current;
    const currentLoadGeneration = loadGeneration.current;
    const quiet = hasSnapshot.current && intent.current.committed;
    if (!quiet) setState(hasSnapshot.current ? 'refreshing' : 'loading');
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
    const gate = createCompatibilityWorkoutGate(controller.signal);
    const { interruption, heartRead, workoutChart, finish } =
      createOverviewInterruptedWorkout({
        signal: controller.signal,
        now,
        compatibilityReady: gate.ready,
        current,
        publish: snapshot => {
          if (mayPublish()) publishWorkout(snapshot);
        },
        selectionCurrent,
        invalidate: invalidateSnapshot,
        decline: retireWorkout,
      });
    interruptedWorkout.current = interruption;
    const publish = (
      snapshot: Parameters<typeof publishChart>[0],
      proof?: OverviewReadContinuity,
      trace?: number,
    ) => {
      if (!mayPublish()) return gate.accept(false);
      const retain = accept(proof, quiet && selectionCurrent());
      startupProtection.current.clear();
      // Chart ownership begins at publication, before the workout tail ends.
      tabRead.current = mayPublish;
      publishChart(snapshot, selectionStart, proof, trace, retain);
      const selected = snapshot.selection.includes('heartRate');
      interruption.accept(selected, proof);
      gate.accept(selected);
      workoutChart.ordinaryPublished(selected);
      if (!selected) settleNoWorkout(activeRead, controller, setHeart);
      return true;
    };
    const load = async (discardRetries: number) => {
      if (!current()) return;
      if (!visible.current) return retry();
      readRefs.reads.current++;
      try {
        const { readIsolatedOverview: read, openLocalAgentMemoryDatabase } =
          require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
        const result = await readStartupOrCanonicalOverview(
          warm,
          (intent.current.first
            ? read?.readInitial
            : quiet && read?.readCommitted) || read,
          heartRead.now,
          controller.signal,
          publish,
          startupProtection.current.observe(
            currentLoadGeneration,
            () => current() && visible.current && !hasSnapshot.current,
          ),
          () => reborrowScope(selectionCurrent),
        );
        if (result === 'published' || controller.signal.aborted)
          return await finish();
        if (result === 'discarded' || discardRetries > 0)
          return retries.discard(discardRetries);
        if (!mayPublish()) return;
        publish(
          await loadOverviewCompatibilityProjection(
            openLocalAgentMemoryDatabase,
            heartRead.now,
            controller.signal,
          ),
        );
        await finish();
      } catch {
        if (current()) {
          intent.current.first = false;
          terminalFailure = true;
          controller.abort();
          setState(hasSnapshot.current ? 'stale' : 'failed');
        }
      } finally {
        if (active && !retries.pending()) {
          if (terminalFailure) {
            // Only a real invalidator reopens an exhausted read.
            tabRead.current = () => true;
          } else if (tabRead.current !== mayPublish || !current() || withheld)
            tabRead.current = null;
          if (withheld || (!tabRead.current && !visible.current))
            retry(quiet ? 'committed' : undefined);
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
        intent.current.first = false;
        terminalFailure = true;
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
    accept,
    claimStartup,
    intent,
    readOwner,
    attempt,
    readRefs,
    deferredRead,
    loadGeneration,
    tabRead,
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
    selection: display.selection,
    ...(display.widgets ? { widgets: display.widgets } : {}),
    metrics: display.metrics,
    ...(display.traceAttempt ? { traceAttempt: display.traceAttempt } : {}),
    ...(display.stepsStatus ? { stepsStatus: display.stepsStatus } : {}),
    quantityTruncated: display.quantityTruncated,
    ...(display.bloodPressureEmpty
      ? { bloodPressureEmpty: display.bloodPressureEmpty }
      : {}),
    state: display.state,
    ...(display.heart ? { heart: display.heart } : {}),
    retry,
    save: display.save,
  };
}
