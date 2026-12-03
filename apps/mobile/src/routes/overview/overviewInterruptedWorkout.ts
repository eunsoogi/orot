import { AppState } from 'react-native';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';
import {
  createOverviewHeartGeneration,
  type OverviewHeartWorkoutSnapshot,
} from './overviewHeartGeneration';
import { bindWorkoutChartDiscard } from './overviewWorkoutChartDiscard';
import { overviewMetricWindow } from './overviewMetricWindow';

export type OverviewInterruptedWorkout = {
  pause(): boolean;
  resume(): boolean;
};

export function createOverviewInterruptedWorkout(input: {
  selectionCurrent: () => boolean;
  decline: () => void;
  signal: AbortSignal;
  now?: Date | undefined;
  compatibilityReady?: Promise<boolean>;
  current: () => boolean;
  publish: (receipt: OverviewHeartWorkoutSnapshot) => void;
  invalidate: () => void;
  coverChart?: (covered: boolean) => void;
}) {
  const { signal, current, selectionCurrent, publish, invalidate } = input;
  const initial = createOverviewHeartGeneration(
    signal,
    current,
    input.now,
    input.compatibilityReady,
  );
  const calendar = overviewMetricWindow(initial.now);
  let continuity: OverviewReadContinuity | undefined;
  let interrupted = false;
  let settled = false;
  let phase = 0;
  let attempt: AbortController | undefined;
  const retire = () => attempt?.abort();
  signal.addEventListener('abort', retire, { once: true });
  const sameWindow = () => {
    const now = overviewMetricWindow(new Date());
    return (
      now.fromInclusive === calendar.fromInclusive &&
      now.timeZone === calendar.timeZone
    );
  };
  const interruption = {
    accept(selected: boolean, prove?: OverviewReadContinuity) {
      if (!settled) continuity = selected ? prove : undefined;
    },
    settled() {
      if (!interrupted) settled = true;
    },
    pause() {
      if (!continuity || settled || !current() || !selectionCurrent())
        return false;
      phase++;
      interrupted = true;
      retire();
      initial.retire();
      if (continuity.afterForeground) input.coverChart?.(true);
      return true;
    },
    resume() {
      const prove = continuity;
      if (!interrupted || settled || !prove) return false;
      const revision = ++phase;
      retire();
      const owner = (attempt = new AbortController());
      const live = () =>
        !owner.signal.aborted &&
        !signal.aborted &&
        current() &&
        phase === revision &&
        AppState.currentState === 'active';
      const reprove = () =>
        prove.afterForeground?.(live, owner.signal) ?? prove();
      (async () => {
        if (!live()) return;
        if (!sameWindow() || !selectionCurrent() || !(await reprove())) {
          if (live()) invalidate();
          return;
        }
        if (!live()) return;
        if (!selectionCurrent() || !sameWindow()) return invalidate();
        if (prove.afterForeground) input.coverChart?.(false);
        const replacement = createOverviewHeartGeneration(owner.signal, live);
        const receipt = await replacement.settled;
        if (!live()) return;
        const valid =
          sameWindow() &&
          (await reprove()) &&
          sameWindow() &&
          selectionCurrent();
        if (!live()) return;
        if (!valid) {
          retire();
          invalidate();
          return;
        }
        settled = true;
        if (receipt) publish(receipt);
      })().catch(() => {
        if (live()) invalidate();
      });
      return true;
    },
  };
  const chart = bindWorkoutChartDiscard({
    current: () => current() && selectionCurrent() && !interrupted,
    publish,
    decline: input.decline,
  });
  return {
    interruption,
    heartRead: initial,
    workoutChart: chart,
    finish: chart.follow(initial.settled.finally(interruption.settled)),
  };
}
