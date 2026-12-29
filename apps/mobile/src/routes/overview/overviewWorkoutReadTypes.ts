import type { SqlDatabase } from '@orot/storage';
import type { acquireIndependentReadEpoch } from '../../storage/protectedReadEpoch';
import type {
  PeriodWorkout,
  WorkoutPeriod,
} from '../../healthkit/workoutPeriodCohort';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import type { OverviewWorkoutAnswer } from './overviewWorkoutAnswer';

/** An answer to store, with the database whose workouts it was read for. */
export type AnsweredWorkout = Readonly<{
  answer: OverviewWorkoutAnswer;
  /** The HealthKit UUIDs of the workouts that `answer` covers. */
  workouts: readonly string[];
  database: SqlDatabase;
}>;
export type Read = {
  result: WorkoutPeriodResult;
  answered?: AnsweredWorkout | undefined;
  recoveryOwnerCurrent?: () => boolean;
  snapshotCurrent?: () => boolean;
  recoverWorkoutOnForeground?: () => Promise<Read | undefined>;
  retryWorkout?: () => Promise<Read | undefined>;
};
export type PreviousWorkoutOwner = Readonly<{
  database: SqlDatabase;
  period: WorkoutPeriod;
  cohort: readonly PeriodWorkout[];
  choice: string | null;
  nativeDeadlineRecovery?: true;
}>;
export type OverviewWorkoutReadOwner = {
  epoch?: ReturnType<typeof acquireIndependentReadEpoch>;
  waitForOwner?: () => Promise<boolean> | undefined;
};
