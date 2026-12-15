import { healthPatternPlanFor } from '../healthPatternCatalog';
import {
  eligibleHealthPatternPlans,
  type HealthPatternRecommendationSummary,
} from '../healthPatternEligibility';
import { weekdayWeekendGroup } from '../healthPatternWeekdayWeekend';

export function nonWeekpartPlans(summary: HealthPatternRecommendationSummary) {
  return eligibleHealthPatternPlans(summary).filter(
    plan => plan.group !== weekdayWeekendGroup,
  );
}

/** The stock fixture observes both calendar groups for these exact quantities,
 * even in its shorter window. This must not admit extra cross-metric plans. */
export function expectPointWeekparts(
  summary: HealthPatternRecommendationSummary,
  crossMetricCount: number,
) {
  expect(summary.status).toBe('ready');
  expect(nonWeekpartPlans(summary)).toHaveLength(crossMetricCount);
  const metrics = [
    'body-mass',
    'diastolic-pressure',
    'systolic-pressure',
  ] as const;
  expect(
    eligibleHealthPatternPlans(summary)
      .filter(plan => plan.group === weekdayWeekendGroup)
      .map(plan => plan.id),
  ).toEqual(
    metrics.map(metric => {
      const plan = healthPatternPlanFor(
        metric,
        metric,
        'same_civil_day',
        weekdayWeekendGroup,
      );
      if (!plan) throw Error('Missing weekday/weekend quantity comparison');
      return plan.id;
    }),
  );
}
