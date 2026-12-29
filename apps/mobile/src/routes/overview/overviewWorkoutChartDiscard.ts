import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';
import { executeHealthMetricRead } from '../../healthkit/executeHealthMetricRead';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

export type DiscardedWorkoutChart = {
  snapshot: OverviewHeartWorkoutSnapshot;
  keepPaint: boolean;
};

/** An ordinary retry parks the exact workout producer separately. A selected
 * chart may reuse its receipt only while the selection, owner and epoch remain current. */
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
    async discard(
      owner: AbortController,
      shown: { readonly current: OverviewHeartWorkoutSnapshot | undefined },
    ): Promise<DiscardedWorkoutChart | undefined> {
      chartCurrent = undefined;
      discarded = true;
      const snapshot = settled;
      if (
        !input.current() ||
        snapshot?.workout.status !== 'available' ||
        !snapshot.snapshotCurrent
      )
        return;
      // A chart discard can mean OS protection refusal as well as unrelated SQL contention.
      // Only re-admit the already painted receipt; a denied or unknown check parks it.
      const available =
        snapshot === shown.current &&
        snapshot.snapshotCurrent() &&
        (await executeHealthMetricRead(owner, async () => {
          try {
            const native = conversationExecutionNative();
            return (
              native?.bridgeAvailable &&
              (await native.protectedDataAvailable()) === true
            );
          } catch {
            return false;
          }
        }));
      if (!input.current()) return;
      return {
        snapshot,
        keepPaint: available === true && snapshot.snapshotCurrent(),
      };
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
