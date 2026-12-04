import { markColdOverview } from '../../appEntry/coldOverviewTrace';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';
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
  // Keep diagnostic provenance with the rows through React batching.
  const [{ metrics, traceAttempt }, setChart] = useState<{
    metrics: Partial<Record<OverviewMetric, OverviewMetricProjection>>;
    traceAttempt?: number | undefined;
  }>({ metrics: {} });
  const [unconfirmedSteps, setUnconfirmedSteps] = useState(false);
  const [chartCovered, setChartCovered] = useState(false);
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
        (unconfirmedSteps ? ('partial-empty' as const) : undefined));
  const chartContinuity = useRef<{
    revision: number;
    prove: OverviewReadContinuity;
  }>(undefined);

  const publishChart = useCallback(
    (
      snapshot: SelectedOverviewSnapshot,
      revision: number,
      prove?: OverviewReadContinuity,
      attempt?: number,
    ) => {
      chartContinuity.current = prove ? { revision, prove } : undefined;
      const plan = snapshot.chart.deferredSteps;
      const read = plan && prove ? { plan, confirm: prove } : undefined;
      if (selectionGeneration.current === revision) {
        setSelection(snapshot.selection);
        // Even legacy defaults become an admitted configuration after this
        // read. Clearing protected values must not drop the enabled slots.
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
      setChart({ metrics: nextMetrics, traceAttempt: attempt });
      if (attempt !== undefined)
        markColdOverview('ordinary', 'publication', 'completed', attempt);
      setQuantityTruncated(snapshot.chart.quantityTruncated);
      hasSnapshot.current = true;
      setChartCovered(false);
      setState('ready');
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
  // Withhold an unproved value while still allowing its exact receipt to be revalidated.
  const retireWorkout = useCallback((keepReceipt = false) => {
    if (!keepReceipt) {
      heartReceipt.current?.retire();
      heartReceipt.current = undefined;
    }
    setHeart(retiredWorkout);
  }, []);
  const clearSnapshot = useCallback(
    (abort = true, keepWorkoutReceipt = false) => {
      hasSnapshot.current = false;
      chartContinuity.current = undefined;
      if (abort) activeRead.current?.abort();
      // An inconclusive re-admission may withdraw all paint without retiring the same receipt.
      if (!keepWorkoutReceipt) {
        heartReceipt.current?.retire();
        heartReceipt.current = undefined;
      }
      setHeart(undefined);
      setChart({ metrics: {} });
      setStepRequest(undefined);
      setUnconfirmedSteps(false);
      setQuantityTruncated(false);
      setChartCovered(false);
      setState('loading');
    },
    [activeRead],
  );
  const discardOrdinaryChart = useCallback(
    (pending?: OverviewHeartWorkoutSnapshot) => {
      const receipt = heartReceipt.current;
      // An available result is hidden until independently re-proved. The
      // existing explicit native refusal can retain its own later recovery.
      const park = pending !== undefined && receipt === pending;
      const refusal =
        receipt?.workout.status === 'unavailable' &&
        receipt.recoverWorkoutOnForeground !== undefined &&
        receipt.recoveryOwnerCurrent?.() === true;
      clearSnapshot(false, park || refusal);
      if (park) heartReceipt.current = undefined;
      if (refusal) setHeart(receipt);
    },
    [clearSnapshot],
  );
  const reportUnavailable = useCallback(() => setState('failed'), []);
  const readOrdinary = useCallback(
    async (signal: AbortSignal, current: () => boolean) => {
      const currentRead = () => !signal.aborted && current();
      if (!currentRead()) return false;
      const revision = selectionGeneration.current;
      const proof = chartContinuity.current;
      if (
        proof?.revision === revision &&
        (await conversationExecutionNative()
          ?.protectedDataAvailable()
          .catch(() => false)) === true &&
        currentRead() &&
        (await (
          proof.prove.afterForeground?.(currentRead, signal) ?? proof.prove()
        ).catch(() => false)) &&
        currentRead() &&
        chartContinuity.current === proof &&
        selectionGeneration.current === revision
      )
        return true;
      if (!currentRead()) return false;
      let accepted = false;
      // This lane only admits the independent SQLCipher chart receipt. It
      // neither dispatches HealthKit workout work nor falls back to a writer.
      const outcome =
        await require('../../storage/secureDatabase').readIsolatedOverview?.(
          new Date(),
          signal,
          (snapshot, continuity, attempt) => {
            if (!currentRead() || revision !== selectionGeneration.current)
              return;
            setHeart(
              snapshot.selection.includes('heartRate')
                ? retiredWorkout
                : undefined,
            );
            publishChart(snapshot, revision, continuity, attempt);
            accepted = true;
          },
        );
      return outcome === 'published' && accepted && currentRead();
    },
    [publishChart],
  );
  const save = useCallback(async (next: readonly OverviewMetricChoice[]) => {
    const storage = require('../../storage/secureDatabase');
    await saveOverviewMetricSelection(await storage.openLocalStorage(), next);
    selectionGeneration.current += 1;
    const revision = selectionGeneration.current;
    setStepRequest(request => (request ? { ...request, revision } : request));
    setSelection(next);
  }, []);
  return {
    selection,
    widgets,
    save,
    metrics: displayedMetrics,
    traceAttempt,
    chartCovered,
    setChartCovered,
    stepsStatus,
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
  };
}
