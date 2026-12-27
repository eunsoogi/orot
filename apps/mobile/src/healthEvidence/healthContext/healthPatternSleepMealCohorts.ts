import { localQueryTimestampKey } from '@orot/storage';
import {
  HEALTH_PATTERN_CATALOG,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import type { HealthPatternAvailability } from './healthPatternEligibility';
import type { PatternMealDay } from './healthPatternMealAggregate';
import {
  patternMealMinute,
  selectedMealSleepMetric,
} from './healthPatternMealNight';
import type { PatternSleepEpisode } from './healthPatternSleepAggregate';
import {
  measuredSleepValue,
  patternSleepFields,
} from './healthPatternSleepStepsCohort';
import { sleepWeekPartReferenceMode } from './healthPatternSleepWeekParts';
import { measuredAvailability } from './healthPatternSummaryCohort';

const plans = HEALTH_PATTERN_CATALOG.filter(selectedMealSleepMetric);

export const mealSide = (plan: HealthPatternPlan): keyof PatternMealDay =>
  plan.exposure === 'first-recorded-meal-clock' ? 'first' : 'last';

/** Nights whose evening has a meal record that came before sleep and whose
 * sleep recorded this measure. Availability and the selected reader share it. */
export function pairedMealNights(
  plan: HealthPatternPlan,
  nights: readonly PatternSleepEpisode[],
  mealDays: ReadonlyMap<string, PatternMealDay>,
) {
  const metric = selectedMealSleepMetric(plan);
  const field = patternSleepFields.find(([name]) => name === metric)?.[1];
  if (!field) return [];
  return nights.flatMap(episode => {
    const at = mealDays.get(episode.bedtimeDate)?.[mealSide(plan)];
    return at !== undefined &&
      localQueryTimestampKey(at) < episode.onsetKey &&
      measuredSleepValue(episode, field) !== undefined
      ? [{ episode, at }]
      : [];
  });
}

/** Each pair cites one meal. Its night is cited record by record while that
 * fits the shared budget, and as one openable night receipt above it. */
export function mealSleepReferenceMode(
  pairs: ReturnType<typeof pairedMealNights>,
  memberLimit: number,
) {
  return sleepWeekPartReferenceMode(
    pairs.map(pair => pair.episode),
    memberLimit,
    pairs.length,
  );
}

export function mealSleepAvailability(
  nights: readonly PatternSleepEpisode[],
  mealDays: ReadonlyMap<string, PatternMealDay>,
  timeZone: string,
  canSelect: (plan: HealthPatternPlan) => boolean,
  memberLimit: number,
): HealthPatternAvailability[] {
  return plans.filter(canSelect).flatMap(plan => {
    const pairs = pairedMealNights(plan, nights, mealDays);
    const mode = mealSleepReferenceMode(pairs, memberLimit);
    if (!pairs.length || !mode) return [];
    return measuredAvailability(
      plan.exposure,
      plan.outcome,
      pairs.map(({ episode, at }) => ({
        exposure: patternMealMinute(episode.bedtimeDate, at, timeZone),
        selectedReferenceCount:
          1 + (mode === 'episode' ? 1 : episode.memberCount),
      })),
      'same_night',
      'earlier_vs_later_observed',
    );
  });
}
