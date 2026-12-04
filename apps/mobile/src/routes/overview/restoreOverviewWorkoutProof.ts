import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';

export type WorkoutProofVerdict = Awaited<
  ReturnType<NonNullable<OverviewHeartWorkoutSnapshot['revalidate']>>
>;

/** Restore only the exact parked workout after its own positive read proof.
 * An ordinary-chart success is not permission to publish a workout value. */
function restoreOverviewWorkoutProof(
  receipt: OverviewHeartWorkoutSnapshot,
  owner: {
    current: () => boolean;
    publish: (receipt: OverviewHeartWorkoutSnapshot) => void;
    retire: () => void;
    sourceChanged: () => void;
  },
) {
  if (!receipt.revalidate || !owner.current()) return;
  const finish = (verdict: WorkoutProofVerdict) => {
    if (!owner.current()) return;
    if (verdict === 'unchanged') owner.publish(receipt);
    else {
      owner.retire();
      if (verdict === 'changed') owner.sourceChanged();
    }
  };
  receipt.revalidate().then(finish, () => finish('unavailable'));
}

/** A second app switch invalidates an in-flight probe, but keeps the workout
 * demand until the exact receipt can be checked in the new foreground phase. */
export function createWorkoutProofRecovery(owner: {
  revision: () => number;
  restoreOffset: (current: () => boolean) => void;
  publish: (receipt: OverviewHeartWorkoutSnapshot) => void;
  retire: () => void;
  sourceChanged: () => void;
}) {
  let demand:
    | { receipt: OverviewHeartWorkoutSnapshot; current: () => boolean }
    | undefined;
  const clear = () => {
    demand = undefined;
  };
  const resume = () => {
    const pending = demand;
    if (!pending?.current()) {
      clear();
      return false;
    }
    const revision = owner.revision();
    owner.restoreOffset(pending.current);
    restoreOverviewWorkoutProof(pending.receipt, {
      current: () =>
        demand === pending &&
        owner.revision() === revision &&
        pending.current(),
      publish: receipt => {
        clear();
        owner.publish(receipt);
      },
      retire: () => {
        clear();
        owner.retire();
      },
      sourceChanged: owner.sourceChanged,
    });
    return true;
  };
  return {
    clear,
    resume,
    request(receipt: OverviewHeartWorkoutSnapshot, current: () => boolean) {
      demand = { receipt, current };
      resume();
    },
  };
}

/** An initially unavailable native request may own a separately admitted,
 * one-use foreground operation. Publish only its newly proved receipt. */
export function resumeUnavailableWorkout(
  receipt: OverviewHeartWorkoutSnapshot,
  current: (owner: OverviewHeartWorkoutSnapshot) => boolean,
  publish: (receipt: OverviewHeartWorkoutSnapshot) => void,
  restoreOffset: (ownerCurrent: () => boolean) => void,
) {
  if (!receipt.recoverWorkoutOnForeground) {
    restoreOffset(
      () => current(receipt) && (receipt.recoveryOwnerCurrent?.() ?? true),
    );
    return;
  }
  receipt.recoverWorkoutOnForeground().then(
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
