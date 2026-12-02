/** Workout duration is a sum of distinct persisted sessions, not a sensor measurement.
 * Imports normalize duration to minutes. Category and source remain record metadata. */
export const workoutDurationConcept = 'workout_duration';
export const workoutDurationUnit = 'min';
export const pooledWorkoutDurationSeries = 'workout-duration-total';

export function isWorkoutDurationAmount(amount: number): boolean {
  return Number.isFinite(amount) && amount >= 0;
}

/** SQL owns one row per persisted observation ID; only Overview pools them. */
export function workoutDurationSqlAmount(amount: string): string {
  return `${amount} BETWEEN 0 AND ${Number.MAX_VALUE}`;
}
