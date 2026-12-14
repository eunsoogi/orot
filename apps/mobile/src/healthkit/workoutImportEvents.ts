import { createHealthKitImportCommitSignal } from './healthKitImportCommitSignal';

const workout = createHealthKitImportCommitSignal();
const heartRate = createHealthKitImportCommitSignal();

/** The raw heart-rate source may change native workout-associated values too. */
export const subscribeOverviewHeartRateImportCommitted = heartRate.subscribe;

/** Reports a committed raw Heart Rate input independently of local mirror row counts. */
export const notifyOverviewHeartRateImportCommitted = heartRate.notify;

/** A local signal only: no imported workout identity or contents leave storage. */
export const subscribeWorkoutImportCommitted = workout.subscribe;
export const notifyWorkoutImportCommitted = workout.notify;
