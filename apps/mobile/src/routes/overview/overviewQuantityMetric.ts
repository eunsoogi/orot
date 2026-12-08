import type { OverviewMetric } from './overviewMetricIds';

/** Metrics with one stored quantity series. Blood pressure pairs two. */
export type OverviewQuantityMetric = Exclude<OverviewMetric, 'bloodPressure'>;

export const overviewQuantityConcept = {
  sleep: 'sleep',
  heartRate: 'heart_rate',
  restingHeartRate: 'resting_heart_rate',
  walkingHeartRate: 'walking_heart_rate_average',
  bodyMass: 'body_mass',
  steps: 'step_count',
  workouts: 'workout_duration',
} as const satisfies Record<OverviewQuantityMetric, string>;

export const overviewQuantityUnit = {
  sleep: 'min',
  heartRate: 'count/min',
  restingHeartRate: 'count/min',
  walkingHeartRate: 'count/min',
  bodyMass: 'kg',
  steps: 'count',
  workouts: 'min',
} as const satisfies Record<OverviewQuantityMetric, string>;
