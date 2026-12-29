import {
  createRecordRepository,
  LOCAL_DATA_CLEAR_CHECKPOINT,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { commonObservationRecordId } from '../../healthkit/commonObservations/mapper';
import {
  loadWorkoutPeriodCohort,
  type PeriodWorkout,
} from '../../healthkit/workoutPeriodCohort';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { deviceTimeZone } from '../../i18n/civilTime';
import type { AnsweredWorkout } from './overviewWorkoutReadTypes';
import { overviewWorkoutReadWindow } from './overviewWorkoutSnapshotRecovery';

/** The last answer of the workout heart rate row: the whole BPM that the row
 * shows, or null for a confirmed period without one. `scope` names the local
 * day, the time zone and the workouts that it answers. It draws that row and
 * nothing else; conversation, reports and citations keep their own read. */
export type OverviewWorkoutAnswer = Readonly<{
  scope: string;
  bpm: number | null;
}>;

/** Not in `keptLocalCheckpoints`, so deleting all local data removes it. */
export const workoutAnswerKey = 'home:workout-heart-rate-answer:v1';

export function workoutAnswerScope(
  fromInclusive: string,
  cohort: readonly PeriodWorkout[],
) {
  const workouts = cohort
    .map(({ id, start, end, sourceBundle }) =>
      JSON.stringify([id, start, end, sourceBundle]),
    )
    .sort();
  return JSON.stringify([
    fromInclusive,
    deviceTimeZone(),
    fingerprint(workouts),
  ]);
}

/** The answer to store of one read, with the database that it was read for. */
export function answeredWorkout(
  database: SqlDatabase,
  period: { readonly fromInclusive: string },
  cohort: readonly PeriodWorkout[] | undefined,
  result: WorkoutPeriodResult,
): AnsweredWorkout | undefined {
  const answer =
    cohort &&
    workoutAnswerOf(result, workoutAnswerScope(period.fromInclusive, cohort));
  return (
    answer &&
    cohort && { answer, workouts: cohort.map(({ id }) => id), database }
  );
}

/** A refused, unavailable, failed or timed-out read is not an answer. */
function workoutAnswerOf(
  result: WorkoutPeriodResult,
  scope: string,
): OverviewWorkoutAnswer | undefined {
  if (result.status === 'emptyVisible') return { scope, bpm: null };
  return result.status === 'available' && result.mean >= 1
    ? { scope, bpm: Math.trunc(result.mean) }
    : undefined;
}

function decode(value: string): OverviewWorkoutAnswer | undefined {
  try {
    const { scope, bpm } = JSON.parse(value) as Record<string, unknown>;
    if (
      typeof scope === 'string' &&
      (bpm === null || (Number.isSafeInteger(bpm) && Number(bpm) > 0))
    )
      return { scope, bpm: bpm as number | null };
  } catch {
    // An unreadable row answers nothing.
  }
}

async function currentScope(tx: SqlExecutor, now: Date) {
  const { period } = overviewWorkoutReadWindow(undefined, now);
  const cohort = await loadWorkoutPeriodCohort(
    createRecordRepository({
      execute: tx.execute,
      async transaction() {
        throw new Error('The workout answer only reads the workouts.');
      },
    }),
    period,
    () => true,
  );
  return cohort && workoutAnswerScope(period.fromInclusive, cohort);
}

/** The stored answer while it still answers what the row asks now, `stale`
 * when it no longer does. Read in the snapshot of the charts beside it. */
export async function readStoredWorkoutAnswer(
  tx: SqlExecutor,
  now: Date,
): Promise<OverviewWorkoutAnswer | 'stale' | undefined> {
  const { rows } = await tx.execute(
    'SELECT value FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?',
    [workoutAnswerKey],
  );
  if (!rows[0]) return undefined;
  const stored = decode(String(rows[0].value));
  if (!stored) return 'stale';
  // A failed read of the workouts proves nothing about the stored answer, and
  // it must not take the charts of the same snapshot with it.
  const scope = await currentScope(tx, now).catch(() => null);
  if (scope === null) return undefined;
  return stored.scope === scope ? stored : 'stale';
}

// The workouts name their HealthKit UUID in lower case; iOS stores upper case.
const workoutId = commonObservationRecordId('workouts', '');
/** One statement, so nothing is read again after the row is shown. The next
 * start compares the workouts. A deletion of all data leaves its marker or
 * none of the workouts, so an earlier answer cannot come back after it. */
const storeAnswer = `INSERT INTO healthkit_sync_checkpoints (checkpoint_key, value, updated_at)
  SELECT ?, ?, ?
  WHERE NOT EXISTS (SELECT 1 FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?)
    AND NOT EXISTS (
      SELECT 1 FROM json_each(?) workout WHERE NOT EXISTS (
        SELECT 1 FROM health_observations
        WHERE id IN ('${workoutId}' || workout.value, '${workoutId}' || upper(workout.value))
      )
    )
  ON CONFLICT(checkpoint_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  WHERE value <> excluded.value`;

/** Store the answer of a read, or without a new one delete a stored answer
 * that no longer answers. An unchanged answer writes nothing. Returns what is
 * stored for the period now. */
export async function settleWorkoutAnswer(
  database: SqlDatabase,
  answered: AnsweredWorkout | undefined,
  current: () => boolean,
): Promise<OverviewWorkoutAnswer | undefined> {
  let kept: OverviewWorkoutAnswer | undefined;
  await database.transaction(async tx => {
    kept = undefined;
    if (!current()) return;
    const now = new Date();
    if (answered) {
      const { rowsAffected } = await tx.execute(storeAnswer, [
        workoutAnswerKey,
        JSON.stringify(answered.answer),
        now.toISOString(),
        LOCAL_DATA_CLEAR_CHECKPOINT,
        JSON.stringify(answered.workouts),
      ]);
      if (rowsAffected) {
        kept = answered.answer;
        return;
      }
    }
    const stored = await readStoredWorkoutAnswer(tx, now);
    if (stored !== 'stale') kept = stored;
    else if (current())
      await tx.execute(
        'DELETE FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?',
        [workoutAnswerKey],
      );
  });
  return kept;
}
