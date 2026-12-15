import { healthPatternPlanFor } from './healthPatternCatalog';
import { splitObservedHealthPattern } from './healthPatternComparison';
import type { HealthPatternAvailability } from './healthPatternEligibility';

type CountedObservation = Readonly<{
  exposure: number;
  /** Exact distinct canonical members in this disjoint pair. */
  selectedReferenceCount: number;
}>;

export function measuredAvailability(
  exposure: string,
  outcome: string,
  values: readonly (number | CountedObservation)[],
  alignment:
    'same_civil_day' | 'following_civil_day' | 'same_night' = 'same_civil_day',
  group:
    | 'lower_vs_upper_observed'
    | 'earlier_vs_later_observed' = 'lower_vs_upper_observed',
): HealthPatternAvailability[] {
  const plan = healthPatternPlanFor(exposure, outcome, alignment, group);
  const cohorts = splitObservedHealthPattern(
    values.map(value =>
      typeof value === 'number'
        ? { exposure: value, selectedReferenceCount: undefined }
        : value,
    ),
  );
  if (!cohorts || !plan) return [];
  const lowerCount = cohorts.lower.length;
  const upperCount = cohorts.upper.length;
  const cited = [...cohorts.lower, ...cohorts.upper];
  // Ties do not publish references, so they do not consume the result's
  // evidence capacity. The common eligibility consumer applies its own cap.
  const selectedReferenceCount = cited.every(
    item =>
      item.selectedReferenceCount !== undefined &&
      Number.isSafeInteger(item.selectedReferenceCount) &&
      item.selectedReferenceCount > 0,
  )
    ? cited.reduce((sum, item) => sum + (item.selectedReferenceCount ?? 0), 0)
    : undefined;

  return lowerCount + upperCount >= plan.minimumComparablePairs &&
    Math.min(lowerCount, upperCount) >= plan.minimumPerGroup
    ? [
        {
          planId: plan.id,
          comparablePairs: lowerCount + upperCount,
          lowerCount,
          upperCount,
          coverage: 'comparable',
          ...(selectedReferenceCount === undefined
            ? {}
            : { selectedReferenceCount }),
        },
      ]
    : [];
}
