import { executeHealthMetricRead } from '../../healthkit/executeHealthMetricRead';
import { createHealthMetricReadOwner } from '../../healthkit/healthMetricReadOwner';
import { createOverviewTabClockRefresh } from './overviewTabClockRefresh';
import {
  overviewDisplayFacet,
  overviewMetricReaders,
} from './overviewTabReadFacets';
import { createCompatibilityWorkoutGate } from './overviewHeartGeneration';
import {
  createScopedOverviewReadRetry,
  settleOverviewRead,
  useOverviewPresentationInvalidators,
  overviewTabPublicationGate,
  useOverviewPendingTabRead as useTabRead,
  useOverviewReadRefs,
} from './useOverviewPendingTabRead';
import { useCallback, useEffect, useRef } from 'react';
import { useOverviewWorkoutResumption } from './overviewWorkoutResumption';
import { bindWorkoutChartDiscard } from './overviewWorkoutChartDiscard';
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
    publishLocalMetric,
    clearSnapshot,
    discardOrdinaryChart,
    retireWorkout,
    publishWorkout,
    heartReceipt,
  } = display;
  const readRefs = useOverviewReadRefs(activeRead);
  const { loadGeneration, deferredRead } = readRefs;
  const resumption = useOverviewWorkoutResumption(heartReceipt, loadGeneration);
  const startupProtection = useRef(createStartupOverviewProtection());
  const { attempt, retry, intent, accept, canRetain } = useOverviewReadIntent(
    loadGeneration,
    tabRead,
  );
  const invalidateSnapshot = useCallback(() => {
    intent.current.steps = undefined;
    clearSnapshot();
    retry();
  }, [clearSnapshot, intent, retry]);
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
    hasSnapshot,
    deferredRead,
    retry,
    resumption,
    startupProtection: startupProtection.current,
  });
  useOverviewHeartImports(readOwner, retry, readRefs);
  useEffect(() => {
    if (!readOwner || !visible.current || deferOverviewRead(deferredRead))
      return;
    const resumeAttempt = deferredRead.current ?? 0;
    deferredRead.current = undefined;
    let active = true;
    tabRead.current = 'pending';
    const status = { withheld: false, terminalFailure: false };
    const selectionStart = selectionGeneration.current;
    const currentLoadGeneration = loadGeneration.current;
    const owner = createHealthMetricReadOwner();
    const { controller, current } = owner.begin(
      () => currentLoadGeneration === loadGeneration.current,
    );
    activeRead.current = controller;
    const quiet = hasSnapshot.current && intent.current.committed;
    if (!quiet) setState(hasSnapshot.current ? 'refreshing' : 'loading');
    const selectionCurrent = () =>
      current() && selectionGeneration.current === selectionStart;
    const { warm, reborrowScope } = claimStartup(controller, current, retry);
    const now = warm?.now ?? new Date();
    const mayPublish = overviewTabPublicationGate(
      now,
      visible,
      current,
      () => {
        status.withheld = true;
      },
      invalidateSnapshot,
    );
    const clock = createOverviewTabClockRefresh(
      controller.signal,
      () => visible.current && selectionCurrent(),
      (snapshot, proof, trace) =>
        publishChart(snapshot, selectionStart, proof, trace),
      publishLocalMetric,
    );
    const settled = () => clock.onReturn(mayPublish, invalidateSnapshot);
    const gate = createCompatibilityWorkoutGate(controller.signal);
    const heartRead = resumption.begin(controller, current, now, gate.ready);
    const workoutChart = bindWorkoutChartDiscard({
      current: selectionCurrent,
      publish: snapshot => {
        if (mayPublish()) publishWorkout(snapshot);
      },
      decline: retireWorkout,
    });
    const finish = workoutChart.follow(heartRead.settled);
    const publish = (
      snapshot: Parameters<typeof publishChart>[0],
      proof?: OverviewReadContinuity,
      trace?: number,
    ) => {
      if (!mayPublish()) return gate.accept(false);
      const canKeep = quiet && selectionCurrent();
      const retain = accept(snapshot, proof, selectionStart, canKeep, now);
      startupProtection.current.clear();
      clock.accept(snapshot, proof);
      tabRead.current = settled;
      publishChart(snapshot, selectionStart, proof, trace, retain);
      const selected = snapshot.selection.includes('heartRate');
      gate.accept(selected);
      workoutChart.ordinaryPublished(selected);
      if (!selected) settleNoWorkout(activeRead, controller, setHeart);
      return true;
    };
    const canKeepPaint = () => quiet && canRetain(selectionStart, new Date());
    const fail = () => {
      Object.assign(intent.current, { first: false, steps: undefined });
      status.terminalFailure = true;
      controller.abort();
      if (hasSnapshot.current && canKeepPaint()) setState('stale');
      else {
        clearSnapshot(false);
        setState('failed');
      }
    };
    const load = async (discardRetries: number) => {
      if (!current()) return;
      if (!visible.current) return retry();
      readRefs.reads.current++;
      try {
        const { read, compatibility } = overviewMetricReaders(
          intent.current.first,
          quiet,
        );
        const result = await executeHealthMetricRead(controller, () =>
          readStartupOrCanonicalOverview(
            warm,
            read,
            heartRead.now,
            controller.signal,
            publish,
            startupProtection.current.observe(
              currentLoadGeneration,
              () => current() && visible.current && !hasSnapshot.current,
            ),
            () => reborrowScope(selectionCurrent),
          ),
        );
        // A current read with no isolated reader continues through the existing
        // compatibility projection. An abandoned executor must not start that read.
        if (!current()) return;
        if (result === 'published') return await finish();
        if (result === 'discarded' && canKeepPaint()) return fail();
        if (result === 'discarded' || discardRetries > 0)
          return retries.discard(discardRetries);
        if (!mayPublish()) return;
        publish(await compatibility(heartRead.now, controller.signal));
        await finish();
      } catch {
        if (current()) fail();
      } finally {
        if (active && !retries.pending()) {
          if (status.terminalFailure) {
            tabRead.current = () => true;
          } else if (
            tabRead.current !== settled ||
            !current() ||
            status.withheld
          )
            tabRead.current = null;
          if (status.withheld || (!tabRead.current && !visible.current))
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
      fail,
    );
    Promise.resolve().then(() => load(resumeAttempt));
    return () => {
      active = false;
      tabRead.current = null;
      retries.cancel();
      owner.dispose();
      if (activeRead.current === controller) activeRead.current = undefined;
    };
  }, [
    accept,
    canRetain,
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
    publishLocalMetric,
    clearSnapshot,
    setHeart,
    setState,
    selectionGeneration,
    hasSnapshot,
    publishWorkout,
    retireWorkout,
    discardOrdinaryChart,
    invalidateSnapshot,
    resumption,
  ]);
  return { ...overviewDisplayFacet(display), retry };
}
