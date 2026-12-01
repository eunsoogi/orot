import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';

/** An ordinary retry can hide an available workout without retiring its exact
 * producer. Only the next selected chart may reprove that private receipt. */
export function bindWorkoutChartDiscard(input: {
  current: () => boolean;
  publish: (snapshot: OverviewHeartWorkoutSnapshot) => void;
  decline: () => void;
}) {
  let settled: OverviewHeartWorkoutSnapshot | undefined;
  let chartCurrent: boolean | undefined = true;
  let discarded = false;
  let generation = 0;
  let proof: Promise<void> | undefined;
  function restore() {
    const snapshot = settled;
    const pass = generation;
    if (!snapshot || !chartCurrent || !input.current()) return;
    if (!discarded || snapshot.workout.status !== 'available') {
      input.publish(snapshot);
      return;
    }
    const current = () =>
      snapshot === settled &&
      pass === generation &&
      chartCurrent &&
      input.current();
    proof = Promise.resolve()
      .then(() => (current() ? snapshot.revalidate?.() : undefined))
      .catch(() => undefined)
      .then(verdict => {
        if (!current()) return;
        if (
          verdict === 'unchanged' &&
          snapshot.recoveryOwnerCurrent?.() === true
        )
          input.publish(snapshot);
        else {
          snapshot.retire();
          input.decline();
        }
      });
  }
  return {
    discard() {
      generation += 1;
      chartCurrent = undefined;
      discarded = true;
      return settled?.workout.status === 'available' && settled.revalidate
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
      return async () => {
        await observed;
        await proof;
      };
    },
  };
}
