import { t } from '../../i18n';
import {
  HEALTH_PATTERN_METRICS,
  healthPatternPlanById,
  type HealthPatternMetric,
  type HealthPatternPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import { selectedMealSleepMetric } from '../../healthEvidence/healthContext/healthPatternMealNight';
import type { SavedHealthPattern } from '../../storage/savedHealthPattern';

function weekpartRuleKey(metric: HealthPatternMetric) {
  return metric === 'asleep-duration' ||
    metric === 'bedtime-clock' ||
    metric === 'wake-clock'
    ? 'healthPatterns.comparison.weekpartSleepRule'
    : 'healthPatterns.comparison.weekpartRule';
}

export function healthPatternWeekpartRule(metric: HealthPatternMetric) {
  return t(weekpartRuleKey(metric));
}

/** How a comparison of two observed groups says its records were split. */
export function healthPatternSplitRuleKey(plan: HealthPatternPlan) {
  const { exposure, outcome, alignment } = plan;
  if (selectedMealSleepMetric(plan))
    return 'healthPatterns.comparison.mealNightRule';
  const sameDay = alignment === 'same_civil_day';
  if (HEALTH_PATTERN_METRICS[exposure].unit === 'local-minute')
    return sameDay &&
      outcome === 'steps' &&
      (exposure === 'workout-start-clock' || exposure === 'workout-end-clock')
      ? 'healthPatterns.comparison.workoutClockStepsRule'
      : 'healthPatterns.comparison.timingRule';
  return sameDay &&
    exposure === 'steps' &&
    (outcome === 'workout-active-minutes' ||
      outcome === 'workout-elapsed-minutes' ||
      outcome === 'workout-sessions')
    ? 'healthPatterns.comparison.stepWorkoutRule'
    : 'healthPatterns.comparison.rule';
}

/** The sentence that used to end each split rule. The words before it depend on
 * the saved split and have not changed. */
const legacySplitEndings = {
  'healthPatterns.comparison.rule': ' 원인이나 진단을 뜻하지 않아요.',
  'healthPatterns.comparison.timingRule':
    ' 차이의 원인이나 진단을 뜻하지 않아요.',
  'healthPatterns.comparison.stepWorkoutRule': ' 차이의 원인을 뜻하지 않아요.',
  'healthPatterns.comparison.workoutClockStepsRule':
    ' 차이의 원인을 뜻하지 않아요.',
};

const legacyRules = {
  'healthPatterns.comparison.weekpartRule':
    '이 기간에 실제로 기록된 월~금과 토~일을 비교했어요. 기록이 있는 날만 포함하고, 각 그룹에 최소 4일이 필요해요. 공휴일은 따로 구분하지 않아요. 차이의 원인이나 진단을 뜻하지 않아요.',
  'healthPatterns.comparison.weekpartSleepRule':
    '잠들기 시작한 날짜를 기준으로 월~금과 토~일을 비교했어요. 기록이 있는 밤만 포함하고, 각 그룹에 최소 네 밤이 필요해요. 공휴일은 따로 구분하지 않으며, 차이의 원인이나 진단을 뜻하지 않아요.',
};

/** First sentences saved before they named their groups. Only the words around
 * the saved difference changed, so its number and direction are kept. */
const legacyStatements = [
  ['Higher', '두 번째 그룹의 평균이 ', ' 더 높았어요.'],
  ['Lower', '두 번째 그룹의 평균이 ', ' 더 낮았어요.'],
  ['Later', '두 번째 그룹의 평균 시각이 ', ' 더 늦었어요.'],
  ['Earlier', '두 번째 그룹의 평균 시각이 ', ' 더 빨랐어요.'],
] as const;

/** Name the groups in a saved answer as its card does. The app always ends an
 * answer with the statement, group line and rule, so only that place is read. */
function nameSavedGroups(answer: string, plan: HealthPatternPlan) {
  const paragraphs = answer.split('\n\n');
  const at = paragraphs.length - 3;
  const statement = paragraphs[at];
  const legacy = legacyStatements.find(
    ([, start, end]) => statement?.startsWith(start) && statement.endsWith(end),
  );
  if (!statement || !legacy) return answer;
  const [change, start, end] = legacy;
  const groups =
    HEALTH_PATTERN_METRICS[plan.exposure].unit === 'local-minute'
      ? 'timing'
      : 'amount';
  paragraphs[at] = t(`healthPatterns.comparison.${groups}${change}`, {
    diff: statement.slice(start.length, -end.length),
  });
  return paragraphs.join('\n\n');
}

/** Display/copy only for an already admitted receipt; never mutate stored prose. */
export function savedAnswerText(row: {
  readonly answer: string;
  readonly healthPattern?: SavedHealthPattern;
  readonly directPhoto?: true;
  readonly partial?: true;
}) {
  const { answer, healthPattern, partial, directPhoto } = row;
  if (!healthPattern || partial || directPhoto) return answer;
  const plan = healthPatternPlanById(healthPattern.planId);
  if (!plan || plan.group === 'observed_nights') return answer;
  if (plan.group !== 'weekday_vs_weekend_observed') {
    const named = nameSavedGroups(answer, plan);
    const key = healthPatternSplitRuleKey(plan);
    // Meal comparisons were first saved without the retired sentence.
    if (key === 'healthPatterns.comparison.mealNightRule') return named;
    const ending = legacySplitEndings[key];
    return named.endsWith(ending) ? named.slice(0, -ending.length) : named;
  }
  const legacy = '\n\n' + legacyRules[weekpartRuleKey(plan.outcome)];
  return answer.endsWith(legacy)
    ? answer.slice(0, -legacy.length) +
        '\n\n' +
        healthPatternWeekpartRule(plan.outcome)
    : answer;
}
