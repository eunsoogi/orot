import type { SqlDatabase } from '@orot/storage';
import type { acquireIndependentReadEpoch } from '../../storage/protectedReadEpoch';
import type {
  PeriodWorkout,
  WorkoutPeriod,
} from '../../healthkit/workoutPeriodCohort';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';

export type Read = {
  result: WorkoutPeriodResult;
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
