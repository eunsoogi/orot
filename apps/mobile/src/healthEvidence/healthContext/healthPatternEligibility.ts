import { compareTimestamps } from '@orot/domain';
import { civilDateTime, dateKey, dayStart, shiftDate } from './calendarDate';
import {
  HEALTH_PATTERN_CATALOG,
  healthPatternPlanById,
  healthPatternPlanFor,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import type { HealthContextWindow } from './types';
import { validateHealthContextWindow } from './window';

/** Up to this many, a result cites every record on its own. */
export const MAX_INDIVIDUAL_HEALTH_PATTERN_REFERENCES = 64;
/** Beyond it a result cites one source per day and record kind. Eight weeks,
 * the longest period offered, need one for each side of 56 days. */
export const MAX_SELECTED_HEALTH_PATTERN_REFERENCES = 2 * 56;

/** Pre-aggregated, protected summary witness. Counts are app-only eligibility,
 * never copied from a model response or sent to a provider. */
export type HealthPatternAvailability =
  | Readonly<{
      coverage: 'observed';
      planId: string;
      observationCount: number;
      selectedReferenceCount: number;
    }>
  | Readonly<{
      planId: string;
      comparablePairs: number;
      /** Count of distinct selected references in the qualifying groups. */
      selectedReferenceCount?: number;
      lowerCount: number;
      upperCount: number;
      coverage: 'comparable' | 'non_comparable';
    }>;
export type HealthPatternRecommendationSummary =
  | Readonly<{
      status: 'ready';
      window: HealthContextWindow;
      availability: readonly HealthPatternAvailability[];
    }>
  | Readonly<{ status: 'unavailable' | 'cancelled' }>;

export function completePatternDays(window: HealthContextWindow) {
  try {
    const { from, to, formatter } = validateHealthContextWindow(window);
    let first = dateKey(formatter, from);
    const fromMidnight = new Date(dayStart(first, formatter)).toISOString();
    if (compareTimestamps(window.fromInclusive, fromMidnight) > 0)
      first = shiftDate(first, 1);
    const lastExclusive = dateKey(formatter, to);
    return (civilDateTime(lastExclusive) - civilDateTime(first)) / 86_400_000;
  } catch {
    return 0;
  }
}

function fitsSelectedHealthPatternReferences(
  plan: HealthPatternPlan,
  item: HealthPatternAvailability,
) {
  if (item.coverage === 'observed')
    return (
      plan.group === 'observed_nights' &&
      Number.isSafeInteger(item.observationCount) &&
      item.observationCount >= plan.minimumComparablePairs &&
      Number.isSafeInteger(item.selectedReferenceCount) &&
      item.selectedReferenceCount >= item.observationCount &&
      item.selectedReferenceCount <= MAX_SELECTED_HEALTH_PATTERN_REFERENCES
    );
  if (plan.group === 'observed_nights') return false;
  // Exact singleton point pairs and Steps' single grouped alias per day.
  const oneReferencePerSide =
    plan.alignment === 'same_civil_day' &&
    ((plan.exposure === 'body-mass' &&
      (plan.outcome === 'systolic-pressure' ||
        plan.outcome === 'diastolic-pressure')) ||
      (plan.outcome === 'body-mass' &&
        (plan.exposure === 'systolic-pressure' ||
          plan.exposure === 'diastolic-pressure' ||
          plan.exposure === 'steps')));
  // A week-part comparison uses one exact series for both slots.
  const minimum =
    plan.group === 'weekday_vs_weekend_observed'
      ? item.comparablePairs
      : 2 * item.comparablePairs;
  const count = oneReferencePerSide ? minimum : item.selectedReferenceCount;
  // `count` is every cited record. More of them than fit one by one are cited
  // per day, which needs `minimum` sources, so many records never hide a plan.
  return (
    count !== undefined &&
    Number.isSafeInteger(count) &&
    count >= minimum &&
    minimum <= MAX_SELECTED_HEALTH_PATTERN_REFERENCES
  );
}

/** Shared origin-neutral menu eligibility. The enclosing service owns the
 * authorized summary lifecycle; absent or ambiguous certificates never mean
 * zero, success, or permission to read detail. */
export function eligibleHealthPatternPlans(
  summary: HealthPatternRecommendationSummary,
  additionalPlans: readonly HealthPatternPlan[] = [],
  preferred: ReadonlySet<string> = new Set(),
): readonly HealthPatternPlan[] {
  if (summary.status !== 'ready') return [];
  const maximumDays = completePatternDays(summary.window);
  const plans = new Map(HEALTH_PATTERN_CATALOG.map(plan => [plan.id, plan]));
  for (const proposal of additionalPlans) {
    const known = healthPatternPlanFor(
      proposal.exposure,
      proposal.outcome,
      proposal.alignment,
      proposal.group,
    );
    if (known?.id === proposal.id) plans.set(known.id, known);
  }
  const claims = new Map<string, HealthPatternAvailability | null>();
  for (const item of summary.availability) {
    if (!healthPatternPlanById(item.planId)) continue;
    claims.set(item.planId, claims.has(item.planId) ? null : item);
  }
  return [...plans.values()]
    .flatMap(plan => {
      const item = claims.get(plan.id);
      // A complete night spans two calendar days. This is only a witness
      // for the recorded mean, never for two comparable cohorts.
      if (item?.coverage === 'observed')
        return fitsSelectedHealthPatternReferences(plan, item) &&
          item.observationCount < maximumDays
          ? [{ plan, balance: 0, count: item.observationCount }]
          : [];
      const maximumPairs =
        maximumDays - (plan.alignment === 'same_civil_day' ? 0 : 1);
      if (
        item?.coverage !== 'comparable' ||
        !Number.isSafeInteger(item.lowerCount) ||
        !Number.isSafeInteger(item.upperCount) ||
        !Number.isSafeInteger(item.comparablePairs) ||
        item.comparablePairs !== item.lowerCount + item.upperCount ||
        item.comparablePairs > maximumPairs ||
        !fitsSelectedHealthPatternReferences(plan, item) ||
        item.comparablePairs < plan.minimumComparablePairs ||
        Math.min(item.lowerCount, item.upperCount) < plan.minimumPerGroup
      )
        return [];
      return [
        {
          plan,
          balance: Math.min(item.lowerCount, item.upperCount),
          count: item.comparablePairs,
        },
      ];
    })
    .sort(
      (left, right) =>
        right.balance - left.balance ||
        right.count - left.count ||
        // Only break equal evidence ties after an explicit request. Otherwise
        // alphabetical IDs would always hide e.g. a proposed systolic reading.
        Number(preferred.has(right.plan.id)) -
          Number(preferred.has(left.plan.id)) ||
        (left.plan.id < right.plan.id
          ? -1
          : left.plan.id > right.plan.id
            ? 1
            : 0),
    )
    .map(({ plan }) => plan);
}

/** Scope the actual sealed summary before either the deterministic list or model sees it. */
export function freezeSupportedHealthPatternAvailability(
  availability: readonly HealthPatternAvailability[],
  supported?: (plan: HealthPatternPlan) => boolean,
): readonly HealthPatternAvailability[] {
  return Object.freeze(
    availability
      .filter(item => {
        if (!supported) return true;
        const plan = healthPatternPlanById(item.planId);
        return (
          !!plan &&
          supported(plan) &&
          fitsSelectedHealthPatternReferences(plan, item)
        );
      })
      .map(item => Object.freeze(item)),
  );
}
