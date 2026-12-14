import type {
  HealthPatternMetric,
  HealthPatternPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import { t } from '../../i18n';

export const labels = {
  'asleep-duration': 'healthPatterns.metric.asleep',
  'deep-sleep-duration': 'healthPatterns.metric.deepSleep',
  'rem-sleep-duration': 'healthPatterns.metric.remSleep',
  'bedtime-clock': 'healthPatterns.metric.bedtime',
  'wake-clock': 'healthPatterns.metric.wake',
  steps: 'healthPatterns.metric.steps',
  'workout-active-minutes': 'healthPatterns.metric.workoutActive',
  'workout-elapsed-minutes': 'healthPatterns.metric.workoutElapsed',
  'workout-sessions': 'healthPatterns.metric.workoutSessions',
  'workout-start-clock': 'healthPatterns.metric.workoutStart',
  'workout-end-clock': 'healthPatterns.metric.workoutEnd',
  'first-recorded-meal-clock': 'healthPatterns.metric.firstMeal',
  'last-recorded-meal-clock': 'healthPatterns.metric.lastMeal',
  'resting-heart-rate': 'healthPatterns.metric.restingHeartRate',
  'walking-heart-rate': 'healthPatterns.metric.walkingHeartRate',
  'workout-heart-rate': 'healthPatterns.metric.workoutHeartRate',
  'body-mass': 'healthPatterns.metric.bodyMass',
  'systolic-pressure': 'healthPatterns.metric.systolic',
  'diastolic-pressure': 'healthPatterns.metric.diastolic',
} as const satisfies Record<HealthPatternMetric, string>;

export function healthPatternQuestion(plan: HealthPatternPlan) {
  return t(
    plan.group === 'weekday_vs_weekend_observed'
      ? 'healthPatterns.question.weekpart'
      : plan.alignment === 'same_night'
        ? 'healthPatterns.question.sameNight'
        : plan.alignment === 'following_civil_day'
          ? 'healthPatterns.question.followingDay'
          : 'healthPatterns.question.sameDay',
    { exposure: t(labels[plan.exposure]), outcome: t(labels[plan.outcome]) },
  );
}
