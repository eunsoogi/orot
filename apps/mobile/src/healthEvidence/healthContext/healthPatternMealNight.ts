import { localQueryTimestampKey } from '@orot/storage';
import { dateKey, dayFormatter } from './calendarDate';
import {
  healthPatternPlanFor,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  earlyMorningEndMinute,
  healthPatternClockFormatter,
  healthPatternClockMinute,
} from './healthPatternClock';
import type { PatternSleepEpisode } from './healthPatternSleepNights';
import type { HealthContextDay } from './types';

const outcomes = [
  'asleep-duration',
  'deep-sleep-duration',
  'rem-sleep-duration',
  'bedtime-clock',
  'wake-clock',
] as const;

/** First or last recorded meal time against the sleep of that night. */
export function selectedMealSleepMetric(plan: HealthPatternPlan) {
  if (
    (plan.exposure !== 'first-recorded-meal-clock' &&
      plan.exposure !== 'last-recorded-meal-clock') ||
    plan.alignment !== 'same_night' ||
    healthPatternPlanFor(
      plan.exposure,
      plan.outcome,
      plan.alignment,
      plan.group,
    ) !== plan
  )
    return;
  return outcomes.find(metric => metric === plan.outcome);
}

/** Half-open span of one meal day, as sortable timestamp keys. */
export type PatternMealSpan = Readonly<{
  date: string;
  fromKey: string;
  toKey: string;
}>;

/** The one rule for which day a recorded meal belongs to.
 *
 * A day runs from midnight to midnight, but a meal eaten after midnight and
 * before that night's sleep began stays with the evening before. A meal eaten
 * after waking up again keeps its calendar date. When the night before is not
 * known, a meal before 05:00 cannot be placed, so it counts for neither day. */
export function patternMealSpans(
  days: readonly HealthContextDay[],
  nights: readonly PatternSleepEpisode[],
  timeZone: string,
): readonly PatternMealSpan[] {
  const byDate = new Map(days.map(day => [day.date, day]));
  // Each night also decides where the calendar day it ended on begins.
  const nightBefore = new Map(nights.map(night => [night.wakeDate, night]));
  return nights.flatMap(night => {
    const day = byDate.get(night.bedtimeDate);
    if (!day || day.partial) return [];
    const previous = nightBefore.get(day.date);
    return [
      {
        date: day.date,
        fromKey: previous
          ? later(localQueryTimestampKey(day.fromInclusive), previous.onsetKey)
          : earlyMorningEndKey(day.fromInclusive, timeZone),
        toKey: later(localQueryTimestampKey(day.toExclusive), night.onsetKey),
      },
    ];
  });
}

/** Minutes from the midnight that opened the meal's day, so 00:30 before
 * sleep sorts after 23:00 on the same day. */
export function patternMealMinute(date: string, at: string, timeZone: string) {
  const minute = healthPatternClockMinute(
    healthPatternClockFormatter(timeZone),
    at,
  );
  return dateKey(dayFormatter(timeZone), Date.parse(at)) === date
    ? minute
    : minute + 1440;
}

// Timestamp keys sort as text in instant order.
const later = (left: string, right: string) => (left > right ? left : right);

/** 05:00 on the local clock, also on a day that changes its UTC offset. */
function earlyMorningEndKey(midnight: string, timeZone: string) {
  const nominal = Date.parse(midnight) + earlyMorningEndMinute * 60_000;
  const minute = healthPatternClockMinute(
    healthPatternClockFormatter(timeZone),
    new Date(nominal).toISOString(),
  );
  return localQueryTimestampKey(
    new Date(nominal + (earlyMorningEndMinute - minute) * 60_000).toISOString(),
  );
}
