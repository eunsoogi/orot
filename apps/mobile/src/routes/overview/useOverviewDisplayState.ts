import {
  armColdOverviewSteps,
  markColdOverview,
} from '../../appEntry/coldOverviewTrace';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';
import type { DiscardedWorkoutChart } from './overviewWorkoutChartDiscard';
import { unavailableOverviewWorkout } from './readOverviewHeartWorkout';
import {
  appendDefaultOverviewArtifacts,
  coalesceOverviewHeartSelection,
  defaultOverviewMetrics,
  saveOverviewMetricSelection,
  type OverviewMetric,
  type OverviewMetricChoice,
  type OverviewWidgetChoice,
} from './metricSelection';
import {
  useDeferredOverviewSteps,
  type OverviewStepRequest,
} from './useDeferredOverviewSteps';
import type { OverviewMetricProjection } from './metricProjection';
import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import type { OverviewWorkoutAnswer } from './overviewWorkoutAnswer';
import { useStoredWorkoutAnswer } from './useStoredWorkoutAnswer';
import { useOverviewWorkoutSectionRetry } from './useOverviewWorkoutSectionRetry';
type SecureDatabase = typeof import('../../storage/secureDatabase');
declare const require: (path: '../../storage/secureDatabase') => SecureDatabase;
const retiredWorkout: OverviewHeartWorkoutSnapshot = {
  workout: unavailableOverviewWorkout,
  retire: () => undefined,
};
export function useOverviewDisplayState(
  activeRead: { current: AbortController | undefined },
  focused: boolean,
) {
  const [selection, setSelection] = useState<readonly OverviewMetricChoice[]>(
    defaultOverviewMetrics,
  );
  const [widgets, setWidgets] = useState<readonly OverviewWidgetChoice[]>();
  // Keep the exact owner witness and diagnostic provenance with the painted rows.
  const [chart, setChart] = useState<{
    metrics: Partial<Record<OverviewMetric, OverviewMetricProjection>>;
    traceAttempt?: number | undefined;
    bloodPressureEmpty?: 'unpaired' | 'truncated' | undefined;
    ownerCurrent?: OverviewReadContinuity['ownerCurrent'];
    workoutAnswer?: SelectedOverviewSnapshot['workoutAnswer'];
  }>({ metrics: {} });
  const { metrics, traceAttempt, bloodPressureEmpty, ownerCurrent } = chart;
  const [unconfirmedSteps, setUnconfirmedSteps] = useState(false);
  const [settledSteps, setSettledSteps] =
    useState<SelectedOverviewSnapshot['settledSteps']>();
  const [stepRequest, setStepRequest] = useState<OverviewStepRequest>();
  const [quantityTruncated, setQuantityTruncated] = useState(false);
  const [heart, setHeart] = useState<OverviewHeartWorkoutSnapshot>();
  const heartReceipt = useRef<OverviewHeartWorkoutSnapshot | undefined>(
    undefined,
  );
  const [state, setState] = useState<
    'loading' | 'ready' | 'refreshing' | 'stale' | 'failed'
  >('loading');
  const selectionGeneration = useRef(0);
  const hasSnapshot = useRef(false);
  const mergedSteps = useDeferredOverviewSteps(
    stepRequest,
    selection.includes('steps'),
    focused,
    selectionGeneration,
  );
  const displayedMetrics = useMemo(() => {
    if (mergedSteps?.status !== 'ready') return metrics;
    if (mergedSteps.metric && mergedSteps.metric !== 'partial-empty')
      return { ...metrics, steps: mergedSteps.metric };
    const others = { ...metrics };
    delete others.steps;
    return others;
  }, [mergedSteps?.status, mergedSteps?.metric, metrics]);
  const stepsStatus =
    mergedSteps?.metric === 'partial-empty'
      ? ('partial-empty' as const)
      : (mergedSteps?.status ??
        settledSteps ??
        (unconfirmedSteps ? ('partial-empty' as const) : undefined));
  const publishChart = useCallback(
    (
      snapshot: SelectedOverviewSnapshot,
      revision: number,
      prove?: OverviewReadContinuity,
      attempt?: number,
      retainVerifiedSteps = false,
    ) => {
      const plan = snapshot.chart.deferredSteps;
      const read = plan && prove ? { plan, confirm: prove } : undefined;
      if (selectionGeneration.current === revision) {
        if (read && attempt !== undefined) armColdOverviewSteps(read.plan);
        setSelection(snapshot.selection);
        // Admitted slots survive withdrawal of protected values.
        setWidgets(
          snapshot.widgets ??
            appendDefaultOverviewArtifacts(
              coalesceOverviewHeartSelection(snapshot.selection),
            ),
        );
        setStepRequest(existing =>
          !read
            ? undefined
            : existing?.plan === read.plan && existing.revision === revision
              ? existing
              : { ...read, revision },
        );
      }
      // The daily source projection does not prove that its packets fit the day.
      const nextMetrics = { ...snapshot.chart.metrics };
      if (plan) delete nextMetrics.steps;
      setUnconfirmedSteps(Boolean(plan));
      setSettledSteps(snapshot.settledSteps);
      setChart(previous => ({
        metrics:
          retainVerifiedSteps &&
          snapshot.settledSteps === 'unavailable' &&
          previous.metrics.steps
            ? { ...nextMetrics, steps: previous.metrics.steps }
            : nextMetrics,
        traceAttempt: attempt,
        bloodPressureEmpty: snapshot.chart.bloodPressureEmpty,
        ownerCurrent: prove?.ownerCurrent,
        workoutAnswer: snapshot.workoutAnswer,
      }));
      if (attempt !== undefined)
        markColdOverview('ordinary', 'publication', 'completed', attempt);
      setQuantityTruncated(snapshot.chart.quantityTruncated);
      hasSnapshot.current = true;
      setState('ready');
    },
    [],
  );
  const publishLocalMetric = useCallback(
    (
      metric: 'sleep' | 'bodyMass' | 'bloodPressure' | 'workouts' | 'steps',
      value: OverviewMetricProjection | undefined,
      empty?: typeof bloodPressureEmpty | 'partial-empty',
    ) => {
      if (metric === 'steps') {
        setStepRequest(undefined);
        setUnconfirmedSteps(false);
        setSettledSteps(empty === 'partial-empty' ? empty : undefined);
      }
      setChart(previous => ({
        ...previous,
        metrics: { ...previous.metrics, [metric]: value },
        ...(metric === 'bloodPressure'
          ? {
              bloodPressureEmpty: empty === 'partial-empty' ? undefined : empty,
            }
          : {}),
      }));
    },
    [],
  );
  const publishWorkout = useCallback(
    (snapshot: OverviewHeartWorkoutSnapshot) => {
      heartReceipt.current = snapshot;
      setHeart(snapshot);
    },
    [],
  );
  const storeWorkoutAnswer = useCallback(
    (workoutAnswer: OverviewWorkoutAnswer | undefined) =>
      setChart(previous => ({ ...previous, workoutAnswer })),
    [],
  );
  useStoredWorkoutAnswer(
    heart,
    chart.workoutAnswer,
    state === 'ready',
    storeWorkoutAnswer,
  );
  // Withhold an unproved value while still allowing its exact receipt to be revalidated.
  const retireWorkout = useCallback((keepReceipt = false) => {
    if (!keepReceipt) {
      heartReceipt.current?.retire();
      heartReceipt.current = undefined;
    }
    setHeart(retiredWorkout);
  }, []);
  const clearSnapshot = useCallback(
    (abort = true, keepWorkoutReceipt: boolean | 'paint' = false) => {
      hasSnapshot.current = false;
      if (abort) activeRead.current?.abort();
      if (!keepWorkoutReceipt) {
        heartReceipt.current?.retire();
        heartReceipt.current = undefined;
      }
      if (keepWorkoutReceipt !== 'paint') setHeart(undefined);
      setChart({ metrics: {} });
      setStepRequest(undefined);
      setUnconfirmedSteps(false);
      setSettledSteps(undefined);
      setQuantityTruncated(false);
      setState('loading');
    },
    [activeRead],
  );
  const discardOrdinaryChart = useCallback(
    (pending?: DiscardedWorkoutChart) => {
      const receipt = heartReceipt.current;
      // An unrelated ordinary discard cannot erase an independently current workout.
      const park = pending !== undefined && receipt === pending.snapshot;
      const keepPaint =
        park && pending.keepPaint && receipt.snapshotCurrent?.() === true;
      const refusal =
        receipt?.workout.status === 'unavailable' &&
        receipt.retryWorkout !== undefined &&
        receipt.recoveryOwnerCurrent?.() === true;
      clearSnapshot(false, keepPaint ? 'paint' : park || refusal);
      if (park && !keepPaint) heartReceipt.current = undefined;
      if (refusal) setHeart(receipt);
    },
    [clearSnapshot],
  );
  const save = useCallback(async (next: readonly OverviewMetricChoice[]) => {
    const storage = require('../../storage/secureDatabase');
    await saveOverviewMetricSelection(await storage.openLocalStorage(), next);
    selectionGeneration.current += 1;
    const revision = selectionGeneration.current;
    setStepRequest(request => (request ? { ...request, revision } : request));
    setSelection(next);
  }, []);
  const workoutRecovery: {
    workoutRetry?: () => boolean;
    workoutRetryPending?: boolean;
  } = useOverviewWorkoutSectionRetry(
    heart,
    heartReceipt,
    selectionGeneration,
    focused,
    publishWorkout,
  );
  return {
    workoutRecovery,
    selection,
    widgets,
    save,
    metrics: displayedMetrics,
    ownerRetired: ownerCurrent?.() === false,
    traceAttempt,
    bloodPressureEmpty,
    stepsStatus,
    quantityTruncated,
    heart,
    workoutAnswer:
      chart.workoutAnswer === 'stale' ? undefined : chart.workoutAnswer,
    setHeart,
    heartReceipt,
    state,
    setState,
    selectionGeneration,
    hasSnapshot,
    publishChart,
    publishLocalMetric,
    clearSnapshot,
    discardOrdinaryChart,
    retireWorkout,
    publishWorkout,
  };
}
