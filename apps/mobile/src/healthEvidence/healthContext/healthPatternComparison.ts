import {
  healthPatternPlanById,
  type HealthPatternMetric,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  matchHealthPatternPairs,
  type HealthPatternPair,
  type HealthPatternSeries,
} from './healthPatternPairing';

import {
  splitObservedWeekParts,
  weekdayWeekendGroup,
} from './healthPatternWeekdayWeekend';

/** Display resolution for a descriptive difference, never clinical thresholds. */
const worthwhileDifference = {
  'asleep-duration': 900,
  'deep-sleep-duration': 300,
  'rem-sleep-duration': 300,
  'bedtime-clock': 30,
  'wake-clock': 30,
  steps: 500,
  'workout-active-minutes': 5,
  'workout-elapsed-minutes': 5,
  'workout-sessions': 1,
  'workout-start-clock': 30,
  'workout-end-clock': 30,
  'first-recorded-meal-clock': 30,
  'last-recorded-meal-clock': 30,
  'resting-heart-rate': 5,
  'walking-heart-rate': 5,
  'workout-heart-rate': 5,
  'body-mass': 0.5,
  'systolic-pressure': 5,
  'diastolic-pressure': 5,
} as const satisfies Record<HealthPatternMetric, number>;

type ComparisonGroup = Readonly<{
  mean: number;
  /** Internal source lineage for explicit open; never part of model prompt. */
  pairs: readonly HealthPatternPair[];
}>;
export type HealthPatternComparison =
  | { readonly status: 'needs_data' | 'non_comparable' }
  | Readonly<{
      status: 'observed';
      planId: string;
      observed: ComparisonGroup;
    }>
  | Readonly<{
      status: 'difference' | 'no_meaningful_difference';
      planId: string;
      exposureSplit: number | null;
      outcomeDifference: number;
      worthwhileDifference: number;
      lower: ComparisonGroup;
      upper: ComparisonGroup;
    }>;

export type ComputedHealthPattern = Extract<
  HealthPatternComparison,
  { planId: string }
>;

/** Only the cited result owns observed pairs. The card and archive receive
 * app-computed quantities without carrying the source series. */
export function healthPatternDisplayFacts(result: ComputedHealthPattern) {
  const values = (group: ComparisonGroup) => ({
    mean: group.mean,
    count: group.pairs.length,
  });
  if (result.status === 'observed')
    return {
      status: result.status,
      planId: result.planId,
      observed: values(result.observed),
    } as const;
  const { lower, upper, ...facts } = result;
  return { ...facts, lower: values(lower), upper: values(upper) } as const;
}

export function splitObservedHealthPattern<T extends { exposure: number }>(
  values: readonly T[],
) {
  const sorted = values
    .map(pair => pair.exposure)
    .sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (!sorted.length) return undefined;
  const split =
    sorted.length % 2
      ? sorted[middle]!
      : sorted[middle - 1]! / 2 + sorted[middle]! / 2;
  return {
    split,
    lower: values.filter(pair => pair.exposure < split),
    upper: values.filter(pair => pair.exposure > split),
  };
}

/** App-calculated association of observed cohorts. Median ties do not silently
 * enter either side. No significance, causation, or medical meaning is inferred. */
export function compareHealthPattern(
  proposed: HealthPatternPlan,
  exposure: HealthPatternSeries,
  outcome: HealthPatternSeries,
): HealthPatternComparison {
  const plan = healthPatternPlanById(proposed.id);
  if (!plan) return { status: 'non_comparable' };
  const weekPart = plan.group === weekdayWeekendGroup;
  if ((weekPart || plan.group === 'observed_nights') && exposure !== outcome)
    return { status: 'non_comparable' };
  const matched = matchHealthPatternPairs(proposed, exposure, outcome);
  if (matched.status !== 'paired') return matched;
  if (matched.pairs.length < plan.minimumComparablePairs)
    return { status: 'needs_data' };
  const group = (pairs: readonly HealthPatternPair[]): ComparisonGroup => ({
    pairs,
    mean: pairs.reduce((mean, pair) => mean + pair.outcome / pairs.length, 0),
  });
  if (plan.group === 'observed_nights') {
    if (matched.pairs.length !== exposure.observations.length)
      return { status: 'non_comparable' };
    return {
      status: 'observed',
      planId: plan.id,
      observed: group(matched.pairs),
    };
  }
  const cohorts = weekPart
    ? splitObservedWeekParts(matched.pairs, pair => pair.outcomeDate)
    : splitObservedHealthPattern(matched.pairs);
  if (!cohorts) return { status: 'needs_data' };
  const { split, lower, upper } = cohorts;
  if (
    lower.length + upper.length < plan.minimumComparablePairs ||
    Math.min(lower.length, upper.length) < plan.minimumPerGroup
  )
    return { status: 'needs_data' };
  const low = group(lower);
  const high = group(upper);
  const difference = high.mean - low.mean;
  const threshold = worthwhileDifference[plan.outcome];
  return {
    status:
      Math.abs(difference) >= threshold
        ? 'difference'
        : 'no_meaningful_difference',
    planId: plan.id,
    exposureSplit: split,
    outcomeDifference: difference,
    worthwhileDifference: threshold,
    lower: low,
    upper: high,
  };
}
