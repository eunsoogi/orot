import { overviewMetricWindow } from './overviewMetricWindow';
import { useCallback, useRef, useState, type RefObject } from 'react';
import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';

/** A real import can replace the shown snapshot without changing its loading chrome. */
export function useOverviewReadIntent(
  generation: RefObject<number>,
  currentRead: RefObject<'pending' | (() => boolean) | null>,
) {
  const [attempt, setAttempt] = useState(0);
  const admitted = useRef<
    | { revision: number; scope: string; proof: OverviewReadContinuity }
    | undefined
  >(undefined);
  const intent = useRef({
    first: true,
    committed: false,
    steps: undefined as
      | { scope: string; revision: number; proof: OverviewReadContinuity }
      | undefined,
  });
  const retry = useCallback(
    (cause?: 'committed') => {
      intent.current.committed = cause === 'committed';
      currentRead.current = null;
      generation.current += 1;
      setAttempt(value => value + 1);
    },
    [currentRead, generation],
  );
  const accept = useCallback(
    (
      snapshot: SelectedOverviewSnapshot,
      proof: OverviewReadContinuity | undefined,
      revision: number,
      keep: boolean,
      now: Date,
    ) => {
      admitted.current =
        proof?.ownerCurrent?.() === true
          ? { revision, scope: metricScope(now), proof }
          : undefined;
      return acceptOverviewRead(
        intent.current,
        snapshot,
        proof,
        revision,
        keep,
      );
    },
    [],
  );
  const canRetain = useCallback((revision: number, now: Date) => {
    const previous = admitted.current;
    return (
      previous?.revision === revision &&
      previous.scope === metricScope(now) &&
      previous.proof.ownerCurrent?.() === true
    );
  }, []);
  return { attempt, retry, intent, accept, canRetain };
}

/** A Steps-only error may show the previous exact snapshot as stale
 * only for the exact admitted civil window, selection and current owner. */
function acceptOverviewRead(
  intent: ReturnType<typeof useOverviewReadIntent>['intent']['current'],
  snapshot: SelectedOverviewSnapshot,
  proof: OverviewReadContinuity | undefined,
  revision: number,
  mayRetain: boolean,
) {
  const scope = snapshot.stepsScope;
  intent.first = false;
  if (scope === undefined || !proof || proof.ownerCurrent?.() !== true) {
    intent.steps = undefined;
    return false;
  }

  const prior = intent.steps;
  const keep =
    mayRetain &&
    snapshot.settledSteps === 'unavailable' &&
    prior?.scope === scope &&
    prior?.revision === revision &&
    prior.proof.ownerCurrent?.() === true;
  if (!keep)
    intent.steps =
      snapshot.settledSteps === undefined && snapshot.chart.metrics.steps
        ? { scope, revision, proof }
        : undefined;
  return keep;
}

function metricScope(now: Date) {
  const { fromInclusive, timeZone } = overviewMetricWindow(now);
  return JSON.stringify([fromInclusive, timeZone]);
}
