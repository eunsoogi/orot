import { t } from '../../i18n';
import {
  healthPatternPlanById,
  type HealthPatternMetric,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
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

const legacyRules = {
  'healthPatterns.comparison.weekpartRule':
    '이 기간에 실제로 기록된 월~금과 토~일을 비교했어요. 기록이 있는 날만 포함하고, 각 그룹에 최소 4일이 필요해요. 공휴일은 따로 구분하지 않아요. 차이의 원인이나 진단을 뜻하지 않아요.',
  'healthPatterns.comparison.weekpartSleepRule':
    '잠들기 시작한 날짜를 기준으로 월~금과 토~일을 비교했어요. 기록이 있는 밤만 포함하고, 각 그룹에 최소 네 밤이 필요해요. 공휴일은 따로 구분하지 않으며, 차이의 원인이나 진단을 뜻하지 않아요.',
};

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
  if (plan?.group !== 'weekday_vs_weekend_observed') return answer;
  const legacy = '\n\n' + legacyRules[weekpartRuleKey(plan.outcome)];
  return answer.endsWith(legacy)
    ? answer.slice(0, -legacy.length) +
        '\n\n' +
        healthPatternWeekpartRule(plan.outcome)
    : answer;
}
