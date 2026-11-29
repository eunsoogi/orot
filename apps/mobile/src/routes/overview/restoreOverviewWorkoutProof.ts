import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';

/** Restore only the exact parked workout after its own positive read proof.
 * An ordinary-chart success is not permission to publish a workout value. */
export function restoreOverviewWorkoutProof(
  receipt: OverviewHeartWorkoutSnapshot,
  owner: {
    current: () => boolean;
    publish: (receipt: OverviewHeartWorkoutSnapshot) => void;
    retire: () => void;
    sourceChanged: () => void;
  },
) {
  if (!receipt.revalidate || !owner.current()) return;
  type Verdict = Awaited<ReturnType<NonNullable<typeof receipt.revalidate>>>;
  const finish = (verdict: Verdict) => {
    if (!owner.current()) return;
    if (verdict === 'unchanged') owner.publish(receipt);
    else {
      owner.retire();
      if (verdict === 'changed') owner.sourceChanged();
    }
  };
  receipt.revalidate().then(finish, () => finish('unavailable'));
}

/** An initially unavailable native request may own a separately admitted,
 * one-use foreground operation. Publish only its newly proved receipt. */
export function resumeUnavailableWorkout(
  receipt: OverviewHeartWorkoutSnapshot,
  current: (owner: OverviewHeartWorkoutSnapshot) => boolean,
  publish: (receipt: OverviewHeartWorkoutSnapshot) => void,
  restoreOffset: (ownerCurrent: () => boolean) => void,
) {
  receipt.recoverWorkoutOnForeground?.().then(
    next => {
      if (!next?.revalidate || !current(receipt)) return;
      publish(next);
      // The native scroll owner runs later and must still belong to the newly published receipt.
      restoreOffset(
        () => current(next) && next.recoveryOwnerCurrent?.() === true,
      );
    },
    () => undefined,
  );
}
