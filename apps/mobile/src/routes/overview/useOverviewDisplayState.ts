import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';
import { useCallback, useRef, useState } from 'react';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';
import { unavailableOverviewWorkout } from './readOverviewHeartWorkout';
import {
  defaultOverviewMetrics,
  saveOverviewMetricSelection,
  type OverviewMetric,
  type OverviewMetricChoice,
  type OverviewWidgetChoice,
} from './metricSelection';
import type { OverviewMetricProjection } from './metricProjection';
import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';
type SecureDatabase = typeof import('../../storage/secureDatabase');
declare const require: (path: '../../storage/secureDatabase') => SecureDatabase;

const retiredWorkout: OverviewHeartWorkoutSnapshot = {
  workout: unavailableOverviewWorkout,
  retire: () => undefined,
};

export function useOverviewDisplayState(activeRead: {
  current: AbortController | undefined;
}) {
  const [selection, setSelection] = useState<readonly OverviewMetricChoice[]>(
    defaultOverviewMetrics,
  );
  const [widgets, setWidgets] = useState<readonly OverviewWidgetChoice[]>();
  const [metrics, setMetrics] = useState<
    Partial<Record<OverviewMetric, OverviewMetricProjection>>
  >({});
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
  const chartContinuity = useRef<{
    revision: number;
    prove: OverviewReadContinuity;
  }>(undefined);

  const publishChart = useCallback(
    (
      snapshot: SelectedOverviewSnapshot,
      revision: number,
      prove?: OverviewReadContinuity,
    ) => {
      chartContinuity.current = prove ? { revision, prove } : undefined;
      if (selectionGeneration.current === revision) {
        setSelection(snapshot.selection);
        setWidgets(snapshot.widgets);
      }
      setMetrics(snapshot.chart.metrics);
      setQuantityTruncated(snapshot.chart.quantityTruncated);
      hasSnapshot.current = true;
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
      setMetrics({});
      setQuantityTruncated(false);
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
        (await proof.prove().catch(() => false)) &&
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
          (snapshot, continuity) => {
            if (!currentRead() || revision !== selectionGeneration.current)
              return;
            setHeart(
              snapshot.selection.includes('heartRate')
                ? retiredWorkout
                : undefined,
            );
            publishChart(snapshot, revision, continuity);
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
    setSelection(next);
  }, []);
  return {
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
  };
}
