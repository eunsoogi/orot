import type { HealthPatternMetric } from './healthPatternCatalog';

/** Names the existing source contract, not an alternate repository or permission. */
export const HEALTH_PATTERN_PROJECTION = {
  'asleep-duration': 'overnight_sleep_episode',
  'deep-sleep-duration': 'overnight_sleep_episode',
  'rem-sleep-duration': 'overnight_sleep_episode',
  'bedtime-clock': 'overnight_sleep_episode',
  'wake-clock': 'overnight_sleep_episode',
  steps: 'protected_health_context_quantity_days',
  'workout-active-minutes': 'canonical_workout_session_days',
  'workout-elapsed-minutes': 'canonical_workout_session_days',
  'workout-sessions': 'canonical_workout_session_days',
  'workout-start-clock': 'canonical_workout_session_days',
  'workout-end-clock': 'canonical_workout_session_days',
  'first-recorded-meal-clock': 'saved_meal_timestamp_days',
  'last-recorded-meal-clock': 'saved_meal_timestamp_days',
  'resting-heart-rate': 'typed_heart_rate_period',
  'walking-heart-rate': 'typed_heart_rate_period',
  'workout-heart-rate': 'approved_workout_heart_rate_period',
  'body-mass': 'protected_health_context_quantity_days',
  'systolic-pressure': 'protected_health_context_quantity_days',
  'diastolic-pressure': 'protected_health_context_quantity_days',
} as const satisfies Record<HealthPatternMetric, string>;
