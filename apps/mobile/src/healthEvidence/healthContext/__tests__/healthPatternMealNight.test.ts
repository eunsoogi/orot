import { localQueryTimestampKey } from '@orot/storage';
import { healthPatternPlanFor } from '../healthPatternCatalog';
import {
  patternMealMinute,
  patternMealSpans,
  selectedMealSleepMetric,
} from '../healthPatternMealNight';
import type { PatternSleepEpisode } from '../healthPatternSleepAggregate';
import { healthContextDays } from '../window';

const timeZone = 'America/New_York';
const night = (
  bedtimeDate: string,
  wakeDate: string,
  onset: string,
): PatternSleepEpisode => ({
  bedtimeDate,
  wakeDate,
  onsetKey: localQueryTimestampKey(onset),
  bedtime: 0,
  wake: 0,
  asleepSeconds: 1,
  memberCount: 1,
});

test('a meal day ends at sleep after midnight and the next day starts there', () => {
  // The clocks go forward at 02:00 on 2035-03-11 in this time zone.
  const days = healthContextDays({
    fromInclusive: '2035-03-09T05:00:00Z',
    toExclusive: '2035-03-14T04:00:00Z',
    timeZone,
  });
  const spans = patternMealSpans(
    days,
    [
      night('2035-03-10', '2035-03-11', '2035-03-11T05:40:00Z'),
      night('2035-03-11', '2035-03-12', '2035-03-12T02:00:00Z'),
    ],
    timeZone,
  );
  const key = localQueryTimestampKey;
  expect(spans).toEqual([
    {
      date: '2035-03-10',
      // The night before is unknown, so this day opens at 05:00.
      fromKey: key('2035-03-10T10:00:00Z'),
      toKey: key('2035-03-11T05:40:00Z'),
    },
    {
      date: '2035-03-11',
      fromKey: key('2035-03-11T05:40:00Z'),
      toKey: key('2035-03-12T04:00:00Z'),
    },
  ]);
  const unknownBefore = patternMealSpans(
    days,
    [night('2035-03-11', '2035-03-12', '2035-03-12T02:00:00Z')],
    timeZone,
  );
  // 05:00 local, although only four hours passed since midnight.
  expect(unknownBefore[0]?.fromKey).toBe(key('2035-03-11T09:00:00Z'));
  expect(
    patternMealMinute('2035-03-10', '2035-03-11T05:30:00Z', timeZone),
  ).toBe(24 * 60 + 30);
});

test('only a meal compared with sleep of the same night uses the meal reader', () => {
  const group = 'earlier_vs_later_observed';
  expect(
    selectedMealSleepMetric(
      healthPatternPlanFor(
        'first-recorded-meal-clock',
        'bedtime-clock',
        'same_night',
        group,
      )!,
    ),
  ).toBe('bedtime-clock');
  for (const [exposure, outcome, alignment] of [
    ['first-recorded-meal-clock', 'steps', 'same_civil_day'],
    ['workout-end-clock', 'bedtime-clock', 'same_night'],
  ] as const)
    expect(
      selectedMealSleepMetric(
        healthPatternPlanFor(exposure, outcome, alignment, group)!,
      ),
    ).toBeUndefined();
});
