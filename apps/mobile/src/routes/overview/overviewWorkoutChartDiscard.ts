import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';

/** An ordinary retry can hide an available workout without retiring its exact
 * producer. A selected chart may reuse the in-memory receipt if its owner
 * and data epoch are still current. */
export function bindWorkoutChartDiscard(input: {
  current: () => boolean;
  publish: (snapshot: OverviewHeartWorkoutSnapshot) => void;
  decline: () => void;
}) {
  let settled: OverviewHeartWorkoutSnapshot | undefined;
  let chartCurrent: boolean | undefined = true;
  let discarded = false;
  function restore() {
    const snapshot = settled;
    if (!snapshot || !chartCurrent || !input.current()) return;
    if (!discarded || snapshot.workout.status !== 'available') {
      input.publish(snapshot);
      return;
    }
    if (snapshot.snapshotCurrent?.() === true) input.publish(snapshot);
    else {
      snapshot.retire();
      input.decline();
    }
  }
  return {
    discard() {
      chartCurrent = undefined;
      discarded = true;
      return settled?.workout.status === 'available' && settled.snapshotCurrent
        ? settled
        : undefined;
    },
    ordinaryPublished(selected: boolean) {
      chartCurrent = selected;
      if (!discarded) return;
      if (selected) restore();
      else {
        settled?.retire();
        settled = undefined;
      }
    },
    follow(read: Promise<OverviewHeartWorkoutSnapshot | undefined>) {
      const observed = read.then(snapshot => {
        if (!snapshot || !input.current()) return;
        settled = snapshot;
        if (
          chartCurrent === undefined &&
          snapshot.workout.status !== 'available'
        )
          input.publish(snapshot);
        else restore();
      });
      return () => observed;
    },
  };
}
