import type { EvidenceReference } from '@orot/agent-runtime';
import { dayFormatter, dayStart, shiftDate } from '../calendarDate';
import {
  HEALTH_PATTERN_METRICS,
  healthPatternPlanFor,
  recordedSleepPlan,
  type HealthPatternMetric,
} from '../healthPatternCatalog';
import { compareHealthPattern } from '../healthPatternComparison';
import {
  HEALTH_PATTERN_PROJECTION,
  matchHealthPatternPairs,
  type HealthPatternSeries,
} from '../healthPatternPairing';

const scope = {
  window: {
    fromInclusive: '2026-10-25T04:00:00Z',
    toExclusive: '2026-11-12T05:00:00Z',
    timeZone: 'America/New_York',
  },
};
const zone = dayFormatter(scope.window.timeZone);
const dates = Array.from({ length: 8 }, (_, index) =>
  shiftDate('2026-10-28', index),
);
const time = (date: string, hours: number) =>
  new Date(dayStart(date, zone) + hours * 3_600_000).toISOString();
const ref = (id: string): EvidenceReference => ({
  sourceKind: 'personal_record',
  sourceId: id,
  sourceRevision: 's1',
  evidenceId: id,
  evidenceRevision: 'e1',
  locator: null,
  effectiveTime: null,
  reviewState: 'reviewed',
});
const metricSeries = (
  metric: HealthPatternMetric,
  values: readonly number[],
  datesForMetric = dates,
): HealthPatternSeries => ({
  scope,
  metric,
  projection: HEALTH_PATTERN_PROJECTION[metric],
  sourceKey: 'synthetic-' + metric,
  unit: HEALTH_PATTERN_METRICS[metric].unit,
  observations: values.map((value, i) => {
    const date = datesForMetric[i]!;
    const overnight = HEALTH_PATTERN_METRICS[metric].shape === 'overnight';
    return {
      from: time(date, overnight ? 22 : 9),
      through: overnight ? time(shiftDate(date, 1), 8) : time(date, 18),
      count: 1,
      value,
      sourceKey: 'synthetic-' + metric,
      references: [ref(metric + '-' + date)],
    };
  }),
});
const sleepPlan = healthPatternPlanFor(
  'asleep-duration',
  'steps',
  'following_civil_day',
  'lower_vs_upper_observed',
)!;
const sameDayPlan = healthPatternPlanFor(
  'steps',
  'body-mass',
  'same_civil_day',
  'lower_vs_upper_observed',
)!;

test('a recorded mean requires a single intact series and never invents a second cohort', () => {
  const nights = metricSeries('asleep-duration', [21_600, 28_800]);
  expect(compareHealthPattern(recordedSleepPlan, nights, nights)).toMatchObject(
    {
      status: 'observed',
      observed: { mean: 25_200 },
    },
  );
  expect(
    compareHealthPattern(recordedSleepPlan, nights, { ...nights }),
  ).toEqual({ status: 'non_comparable' });
  const duplicate = {
    ...nights,
    observations: [...nights.observations, nights.observations[0]!],
  };
  expect(compareHealthPattern(recordedSleepPlan, duplicate, duplicate)).toEqual(
    { status: 'non_comparable' },
  );
  const missing = metricSeries('asleep-duration', []);
  expect(compareHealthPattern(recordedSleepPlan, missing, missing)).toEqual({
    status: 'needs_data',
  });
});

test('following-day sleep cohort respects the DST fold and retains both exact references', () => {
  const sleep = metricSeries(
    'asleep-duration',
    [20000, 21000, 22000, 23000, 27000, 28000, 29000, 30000],
  );
  const activity = metricSeries(
    'steps',
    [3000, 3100, 2900, 3000, 5000, 5100, 4900, 5000],
    dates.map(date => shiftDate(date, 1)),
  );
  const outcome = compareHealthPattern(sleepPlan, sleep, activity);
  expect(outcome).toMatchObject({
    status: 'difference',
    outcomeDifference: 2000,
    worthwhileDifference: 500,
  });
  if (outcome.status !== 'difference')
    throw Error('Expected synthetic difference');
  const fold = outcome.lower.pairs.find(
    pair => pair.outcomeDate === '2026-11-01',
  )!;
  expect(fold.exposureDate).toBe('2026-10-31');
  expect(fold.exposureReferences[0]).toBe(sleep.observations[3]?.references[0]);
  expect(fold.outcomeReferences[0]).toBe(
    activity.observations[3]?.references[0],
  );
});

test('same-day comparison distinguishes worthwhile difference from no difference and missing data', () => {
  const steps = metricSeries(
    'steps',
    [0, 100, 200, 300, 1000, 1100, 1500, 2000],
  );
  const mass = metricSeries('body-mass', [74, 74, 74, 74, 74, 74, 74, 74]);
  expect(compareHealthPattern(sameDayPlan, steps, mass)).toMatchObject({
    status: 'no_meaningful_difference',
    outcomeDifference: 0,
    worthwhileDifference: 0.5,
    lower: {
      pairs: [
        expect.objectContaining({ exposure: 0 }),
        expect.anything(),
        expect.anything(),
        expect.anything(),
      ],
    },
  });
  expect(
    compareHealthPattern(sameDayPlan, steps, {
      ...mass,
      observations: mass.observations.slice(1),
    }),
  ).toEqual({ status: 'needs_data' });
  expect(
    compareHealthPattern(
      sameDayPlan,
      {
        ...steps,
        observations: steps.observations.map(row => ({ ...row, value: 0 })),
      },
      mass,
    ),
  ).toEqual({ status: 'needs_data' });
});

test('a different owner, mixed source or wrong native projection is non-comparable', () => {
  const steps = metricSeries('steps', [100]);
  const mass = metricSeries('body-mass', [70]);
  expect(
    matchHealthPatternPairs(sameDayPlan, steps, {
      ...mass,
      scope: { ...scope },
    }),
  ).toEqual({ status: 'non_comparable' });
  expect(
    matchHealthPatternPairs(sameDayPlan, steps, {
      ...mass,
      projection: 'approved_workout_heart_rate_period',
    }),
  ).toEqual({ status: 'non_comparable' });
  expect(
    matchHealthPatternPairs(sameDayPlan, steps, {
      ...mass,
      observations: [
        ...mass.observations,
        { ...mass.observations[0]!, sourceKey: 'other' },
      ],
    }),
  ).toEqual({ status: 'non_comparable' });
});

test('same-night timing pairs only actual pre-bed events and derives the clock from the timestamp', () => {
  const plan = healthPatternPlanFor(
    'last-recorded-meal-clock',
    'asleep-duration',
    'same_night',
    'earlier_vs_later_observed',
  )!;
  const meals = metricSeries('last-recorded-meal-clock', [9999, 9999]);
  const sleep = metricSeries('asleep-duration', [28000, 29000]);
  const result = matchHealthPatternPairs(
    plan,
    {
      ...meals,
      observations: [
        meals.observations[0]!,
        { ...meals.observations[1]!, through: time(dates[1]!, 23) },
      ],
    },
    sleep,
  );
  expect(result).toMatchObject({
    status: 'paired',
    pairs: [
      {
        exposureDate: dates[0],
        outcomeDate: dates[0],
        exposure: 18 * 60,
        outcome: 28000,
      },
    ],
  });
});

test('unproved and duplicate rows never populate cohorts and candidate cannot lower the quorum', () => {
  const steps = metricSeries('steps', [10, 11, 12, 13, 50, 55, 60, 65]);
  const mass = metricSeries('body-mass', [70, 71, 70, 71, 72, 73, 72, 73]);
  expect(
    compareHealthPattern(
      { ...sameDayPlan, minimumComparablePairs: 1, minimumPerGroup: 1 },
      { ...steps, observations: steps.observations.slice(1) },
      mass,
    ),
  ).toEqual({ status: 'needs_data' });
  expect(
    compareHealthPattern(sameDayPlan, steps, {
      ...mass,
      observations: [...mass.observations, mass.observations[0]!],
    }),
  ).toEqual({ status: 'needs_data' });
  expect(
    compareHealthPattern(sameDayPlan, steps, {
      ...mass,
      observations: [
        { ...mass.observations[0]!, references: [] },
        ...mass.observations.slice(1),
      ],
    }),
  ).toEqual({ status: 'needs_data' });
});
