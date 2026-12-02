import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { bindLocalEncounterProtection } from '../../encounterReview/localEncounterProtection';
import type { WorkoutPeriod } from '../../healthkit/workoutPeriodCohort';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { prepareApprovedOverviewWorkoutHeartRate } from './overviewWorkoutHeartRateRead';

/** The existing approved text turn owns the protected native query. A
 * foreground, keychain generation or database owner change retires it. */
export function createProtectedOverviewWorkoutHeartRateSource(
  database: SqlDatabase,
  isCurrent: (database: SqlDatabase) => boolean,
) {
  const repository = createRecordRepository(database);
  return async (
    approved: WorkoutPeriod,
    signal: AbortSignal,
    turnCurrent: () => boolean,
  ) => {
    const native = bindLocalEncounterProtection(conversationExecutionNative());
    if (!native) return;
    const current = () =>
      !signal.aborted &&
      turnCurrent() &&
      native.currentPhase?.() === 'active' &&
      isCurrent(database);
    return prepareApprovedOverviewWorkoutHeartRate(approved, {
      database,
      repository,
      signal,
      current,
      confirm: async () =>
        current() &&
        (await native.protectedDataAvailable()) === true &&
        current(),
    });
  };
}
