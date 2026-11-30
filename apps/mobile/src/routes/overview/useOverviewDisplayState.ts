import { useCallback, useRef, useState } from 'react';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';
import { unavailableOverviewWorkout } from './readOverviewHeartWorkout';
import {
  defaultOverviewMetrics,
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

  const publishChart = useCallback(
    (snapshot: SelectedOverviewSnapshot, revision: number) => {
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
  const retireWorkout = useCallback(() => {
    heartReceipt.current?.retire();
    heartReceipt.current = undefined;
    setHeart(retiredWorkout);
  }, []);
  const clearSnapshot = useCallback(
    (abort = true) => {
      hasSnapshot.current = false;
      if (abort) activeRead.current?.abort();
      heartReceipt.current?.retire();
      heartReceipt.current = undefined;
      setHeart(undefined);
      setMetrics({});
      setQuantityTruncated(false);
      setState('loading');
    },
    [activeRead],
  );
  const reportUnavailable = useCallback(() => setState('failed'), []);
  const readOrdinary = useCallback(
    async (signal: AbortSignal, current: () => boolean) => {
      const currentRead = () => !signal.aborted && current();
      if (!currentRead()) return false;
      const revision = selectionGeneration.current;
      let accepted = false;
      // This lane only admits the independent SQLCipher chart receipt. It
      // neither dispatches HealthKit workout work nor falls back to a writer.
      const outcome =
        await require('../../storage/secureDatabase').readIsolatedOverview?.(
          new Date(),
          signal,
          snapshot => {
            if (!currentRead() || revision !== selectionGeneration.current)
              return;
            setHeart(
              snapshot.selection.includes('heartRate')
                ? retiredWorkout
                : undefined,
            );
            publishChart(snapshot, revision);
            accepted = true;
          },
        );
      return outcome === 'published' && accepted && currentRead();
    },
    [publishChart],
  );
  return {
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
    reportUnavailable,
    retireWorkout,
    publishWorkout,
    readOrdinary,
  };
}
