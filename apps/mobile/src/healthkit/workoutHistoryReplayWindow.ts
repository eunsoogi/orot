import type { RecordRepository } from '@orot/storage';
import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';
import type { HealthKitAutoSyncDemand } from './autoSyncFeature';

/** Stores only the time of the last completed full workout history replay.
 * It holds no health data and no permission state. */
export const workoutHistoryReplayCheckpointKey =
  'healthkit:auto-sync:last-workout-history-replay';

/** A manual "sync again" tap replays the already-authorized workout history at
 * most once per this window; other taps read only the incremental anchor.
 * A completed permission re-check always replays regardless of the window.
 * 24 hours is a planning default: a permission change made outside the app is
 * recovered on the first manual tap of a new day, without re-reading every
 * workout page on each repeated tap. */
export const manualWorkoutHistoryReplayWindowMs = 24 * 60 * 60 * 1000;

/** True when a manual tap may replay the workout history. A missing or
 * malformed marker, an unreadable checkpoint, or a clock that moved backwards
 * all allow the replay so missed workouts are never left unrecoverable. */
export async function manualWorkoutHistoryReplayDue(
  repository: Pick<RecordRepository, 'getSyncCheckpoint'>,
  now: string,
): Promise<boolean> {
  let last: string | undefined;
  try {
    last = (
      await repository.getSyncCheckpoint(workoutHistoryReplayCheckpointKey)
    )?.value;
  } catch {
    return true;
  }
  const lastMs = last ? Date.parse(last) : NaN;
  const nowMs = Date.parse(now);
  if (Number.isNaN(lastMs) || Number.isNaN(nowMs) || nowMs < lastMs)
    return true;
  return nowMs - lastMs >= manualWorkoutHistoryReplayWindowMs;
}

/** Records a completed replay. A failed write only means the next manual tap
 * replays again, which is the safe direction, so the error is swallowed. */
export async function recordWorkoutHistoryReplay(
  repository: Pick<RecordRepository, 'transaction'>,
  at: string,
): Promise<void> {
  try {
    await repository.transaction(writer =>
      writer.putSyncCheckpoint({
        key: workoutHistoryReplayCheckpointKey,
        value: at,
        updatedAt: at,
      }),
    );
  } catch {
    // Keep the completed import; only the replay throttle falls back to "due".
  }
}

/** The parts of an in-flight sync run that decide a joining manual tap. */
export interface ManualWorkoutReplayRun {
  readonly scope: readonly HealthKitAutoSyncFeature[];
  readonly reached: ReadonlySet<HealthKitAutoSyncFeature>;
  readonly demand: HealthKitAutoSyncDemand;
  /** Set once a pass of the run reached workouts with a replay request. */
  readonly workoutReplayHandled?: boolean;
}

/** Folds a manual replay request into an active run. Returns true only when
 * workouts were already read incrementally, so the window must be checked
 * before a workouts-only follow-up pass may be queued. */
export function foldManualWorkoutReplay(
  run: ManualWorkoutReplayRun,
  demand: HealthKitAutoSyncDemand,
): boolean {
  if (!demand.replayWorkoutsIfDue || demand.replayWorkouts) return false;
  demand.replayWorkoutsIfDue = false;
  // A pass of this run already replayed or decided the window for workouts.
  if (run.workoutReplayHandled) return false;
  if (run.scope.includes('workouts') && !run.reached.has('workouts')) {
    // The not-yet-read workout turn decides the window for this tap too.
    run.demand.replayWorkoutsIfDue = true;
    return false;
  }
  return true;
}
