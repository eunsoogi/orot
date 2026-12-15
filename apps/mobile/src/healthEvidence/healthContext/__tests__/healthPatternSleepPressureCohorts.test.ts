import { healthPatternPlanFor } from '../healthPatternCatalog';
import { pairedPatternPressure } from '../healthPatternPairedPressure';
import {
  sleepPressureAvailability,
  sleepPressureOperands,
} from '../healthPatternSleepPressureCohorts';
import type { PatternSleepEpisode } from '../healthPatternSleepAggregate';
import type { HealthQuantitySeries } from '../types';

const date = (day: number) => '2035-01-' + String(day).padStart(2, '0');

function points(concept: string, source: string): HealthQuantitySeries {
  return {
    concept,
    source,
    unit: 'mmHg',
    days: Array.from({ length: 8 }, (_, index) => {
      const day = date(index + 3);
      const at = day + 'T12:00:00Z';
      return {
        date: day,
        samples: 1,
        firstAt: at,
        lastAt: at,
        mean: 90 + index,
        sum: 90 + index,
        minimum: 90 + index,
        maximum: 90 + index,
        latest: 90 + index,
      };
    }),
  };
}
const high = points('blood pressure systolic', 'healthkit:watch');
const low = points('blood pressure diastolic', 'healthkit:watch');
const episodes = Array.from({ length: 8 }, (_, index) => ({
  bedtimeDate: date(index + 2),
  wakeDate: date(index + 3),
  memberCount: 3,
  asleepSeconds: 18000 + index * 900,
  bedtime: 1200 + index * 10,
  wake: 300 + index * 10,
})) satisfies Pick<
  PatternSleepEpisode,
  | 'bedtimeDate'
  | 'wakeDate'
  | 'memberCount'
  | 'asleepSeconds'
  | 'bedtime'
  | 'wake'
>[];

test('six canonical same-sensor sleep to following-day pressure offers retain exact grouped counts', () => {
  const options = sleepPressureAvailability(
    episodes,
    [high, low],
    plan => sleepPressureOperands(plan) !== undefined,
  );
  expect(options).toHaveLength(6);
  expect(options).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        planId:
          'following_civil_day:asleep-duration:systolic-pressure:lower_vs_upper_observed',
        comparablePairs: 8,
        selectedReferenceCount: 32,
      }),
    ]),
  );
  expect(options.every(row => row.selectedReferenceCount === 32)).toBe(true);
  const plan = healthPatternPlanFor(
    'asleep-duration',
    'systolic-pressure',
    'following_civil_day',
    'lower_vs_upper_observed',
  )!;
  expect(sleepPressureOperands({ ...plan })).toBeUndefined();
});

test('mismatched sibling date, timestamp, or sensor cannot qualify the pressure', () => {
  expect(
    sleepPressureAvailability(
      episodes,
      [high, { ...low, source: 'healthkit:other' }],
      () => true,
    ),
  ).toEqual([]);
  const otherInstant = {
    ...low,
    days: low.days.map(row => ({ ...row, lastAt: row.date + 'T13:00:00Z' })),
  };
  expect(
    pairedPatternPressure([high, otherInstant], 'systolic-pressure')?.points,
  ).toEqual([]);
  expect(sleepPressureAvailability(episodes, [high, low], () => false)).toEqual(
    [],
  );
  expect(
    sleepPressureAvailability(
      episodes.map(row => ({ ...row, memberCount: 512 })),
      [high, low],
      () => true,
    ),
  ).toEqual([]);
});
