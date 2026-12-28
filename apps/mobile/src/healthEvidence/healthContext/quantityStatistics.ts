import { datedQuantityExtrema } from './numericProjection';
import { meanCoverage } from './recordCoverage';
import type { HealthQuantityDay, HeartRateActivityGroup } from './types';

export const round = (value: number) => Math.round(value * 100) / 100;
export const average = (values: readonly number[]) =>
  values.length
    ? round(values.reduce((a, b) => a + b, 0) / values.length)
    : null;

/** Keep activity strata descriptive; never discard an elevated sample or relabel unmatched samples as resting. */
function activityGroups(
  days: readonly HealthQuantityDay[],
): HeartRateActivityGroup[] {
  const groups = new Map<
    HeartRateActivityGroup['context'],
    HeartRateActivityGroup
  >();
  for (const group of days.flatMap(day => day.activityContext ?? [])) {
    const previous = groups.get(group.context);
    groups.set(
      group.context,
      previous
        ? {
            context: group.context,
            samples: previous.samples + group.samples,
            minimum: Math.min(previous.minimum, group.minimum),
            maximum: Math.max(previous.maximum, group.maximum),
          }
        : group,
    );
  }
  return [...groups.values()].sort((a, b) =>
    a.context.localeCompare(b.context),
  );
}

/** Statistics over the given days of one series. */
export function quantityStatistics(
  days: readonly HealthQuantityDay[],
  step: boolean,
  calendar: readonly string[] = [],
) {
  const last = days.at(-1);
  return {
    ...(days.some(day => day.activityContext)
      ? { activityContext: activityGroups(days) }
      : {}),
    recordedDays: days.length,
    sampleCount: days.reduce((sum, day) => sum + day.samples, 0),
    ...datedQuantityExtrema(days),
    meanOfRecordedDailyMeans: step
      ? undefined
      : average(days.map(day => day.mean)),
    meanRecordedDailySampleSum: step
      ? average(days.map(day => day.sum))
      : undefined,
    // A week names its own dates next to its counts.
    ...(calendar.length ? meanCoverage(calendar, days.length) : {}),
    latest: last ? { amount: last.latest, occurredAt: last.lastAt } : null,
  };
}
