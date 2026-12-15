import {
  healthPatternPlanById,
  healthPatternPlanFor,
  type HealthPatternMetric,
  type HealthPatternPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import { selectHealthPatternQuestions } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import { weekdayWeekendGroup } from '../../healthEvidence/healthContext/healthPatternWeekdayWeekend';
import { supportsSelectedHealthPatternPlan } from '../../aiFeatures/integration/selectedPatternQuantityReader';
import {
  questionForm,
  type SuggestedHealthPatternPlan,
} from '../../aiFeatures/integration/healthPatternQuestionWording';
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

export function prepareHealthPatternQuestion(
  suggested: SuggestedHealthPatternPlan,
) {
  const plan = healthPatternPlanById(suggested.id);
  if (!plan) return [];
  const form = questionForm(suggested.questionAst);
  if (!form)
    return [Object.freeze({ plan, question: healthPatternQuestion(plan) })];
  const key =
    plan.group === 'weekday_vs_weekend_observed'
      ? 'healthPatterns.suggestedQuestion.weekpart'
      : plan.alignment === 'same_night'
        ? 'healthPatterns.suggestedQuestion.sameNight'
        : plan.alignment === 'following_civil_day'
          ? 'healthPatterns.suggestedQuestion.followingDay'
          : 'healthPatterns.suggestedQuestion.sameDay';
  const comparison = t(key, { exposure: t(labels[plan.exposure]) });
  const question = t(`healthPatterns.suggestedQuestion.${form}`, {
    comparison,
    outcome: t(labels[plan.outcome]),
  });
  return [Object.freeze({ plan, question })];
}

const minimumQuestions = 3;
const starterQuestions = (
  ['steps', 'asleep-duration', 'workout-sessions'] as const
).flatMap(metric => {
  const plan = healthPatternPlanFor(
    metric,
    metric,
    'same_civil_day',
    weekdayWeekendGroup,
  );
  return plan && supportsSelectedHealthPatternPlan(plan) ? [plan] : [];
});

/** Keep verified recommendations first. Starter questions ask about a
 * comparison without asserting that its records exist. They never enter the
 * model's recommendation input or grant access to any data. */
export function prepareOverviewHealthPatternQuestions(
  eligible: readonly SuggestedHealthPatternPlan[],
) {
  const preferred = selectHealthPatternQuestions(eligible);
  const plans =
    preferred.length >= minimumQuestions
      ? preferred
      : selectHealthPatternQuestions([...preferred, ...starterQuestions]).slice(
          0,
          minimumQuestions,
        );
  return plans.flatMap(prepareHealthPatternQuestion);
}
