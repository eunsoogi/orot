import {
  HEALTH_PATTERN_CATALOG,
  healthPatternPlanById,
  type HealthPatternMetric,
  type HealthPatternPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import {
  healthPatternQuestionCategory,
  minimumQuestionCategories,
  selectHealthPatternQuestions,
} from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import { weekdayWeekendGroup } from '../../healthEvidence/healthContext/healthPatternWeekdayWeekend';
import type { PreparedHealthPatternQuestion } from './healthPatternScreenTypes';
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
  if (plan.group === 'observed_nights')
    return t('healthPatterns.question.recordedSleep');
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
  if (!form || plan.group === 'observed_nights')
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

/** Only a successfully admitted period may offer these display-only questions.
 * They never join the evidence summary, model input or selected comparison. */
export function prepareOverviewHealthPatternQuestions(
  eligible: readonly SuggestedHealthPatternPlan[],
) {
  const preferred = selectHealthPatternQuestions(
    eligible.filter(plan => {
      const canonical = healthPatternPlanById(plan.id);
      return !!canonical && supportsSelectedHealthPatternPlan(canonical);
    }),
  );
  const questions: PreparedHealthPatternQuestion[] = preferred.flatMap(
    prepareHealthPatternQuestion,
  );
  const seen = new Set(preferred.map(healthPatternQuestionCategory));
  for (const plan of HEALTH_PATTERN_CATALOG) {
    if (questions.length >= minimumQuestionCategories) break;
    if (
      plan.group !== weekdayWeekendGroup ||
      !supportsSelectedHealthPatternPlan(plan)
    )
      continue;
    const category = healthPatternQuestionCategory(plan);
    if (seen.has(category)) continue;
    seen.add(category);
    questions.push(
      Object.freeze({
        plan,
        question: healthPatternQuestion(plan),
        insufficientData: true,
      }),
    );
  }
  return questions;
}
