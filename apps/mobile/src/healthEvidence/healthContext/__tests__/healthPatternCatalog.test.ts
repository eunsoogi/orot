import { supportsSelectedHealthPatternPlan } from '../../../aiFeatures/integration/selectedPatternQuantityReader';
import {
  HEALTH_PATTERN_CATALOG,
  healthPatternPlanById,
  healthPatternPlanFor,
  recordedSleepPlan,
} from '../healthPatternCatalog';
import {
  eligibleHealthPatternPlans,
  type HealthPatternAvailability,
  type HealthPatternRecommendationSummary,
} from '../healthPatternEligibility';

const window = {
  fromInclusive: '2026-10-21T04:00:00Z',
  toExclusive: '2026-11-18T05:00:00Z',
  timeZone: 'America/New_York',
};
const summary = (
  availability: readonly HealthPatternAvailability[],
): HealthPatternRecommendationSummary => ({
  status: 'ready',
  window,
  availability,
});
const claim = (
  planId: string,
  lowerCount = 5,
  upperCount = 5,
): Extract<
  HealthPatternAvailability,
  { coverage: 'comparable' | 'non_comparable' }
> => ({
  planId,
  lowerCount,
  upperCount,
  comparablePairs: lowerCount + upperCount,
  selectedReferenceCount: 2 * (lowerCount + upperCount),
  coverage: 'comparable',
});
const first = HEALTH_PATTERN_CATALOG[0]!;
const second = HEALTH_PATTERN_CATALOG[1]!;

test('catalog covers at least one hundred executable questions without inverse same-day padding', () => {
  const executable = HEALTH_PATTERN_CATALOG.filter(
    plan =>
      plan.group !== 'observed_nights' &&
      supportsSelectedHealthPatternPlan(plan),
  );
  expect(executable.length).toBeGreaterThanOrEqual(100);
  expect(new Set(HEALTH_PATTERN_CATALOG.map(row => row.id)).size).toBe(
    HEALTH_PATTERN_CATALOG.length,
  );
  const semantic = HEALTH_PATTERN_CATALOG.map(
    ({ exposure, outcome, alignment, group }) =>
      [
        alignment,
        ...(exposure === outcome ? [group] : []),
        ...(alignment === 'same_civil_day'
          ? [exposure, outcome].sort()
          : [exposure, outcome]),
      ].join(':'),
  );
  expect(new Set(semantic).size).toBe(HEALTH_PATTERN_CATALOG.length);
  for (const row of HEALTH_PATTERN_CATALOG) {
    if (row.group === 'observed_nights') {
      expect(row).toMatchObject({
        exposure: 'asleep-duration',
        outcome: 'asleep-duration',
        alignment: 'same_civil_day',
        minimumComparablePairs: 1,
      });
      expect(supportsSelectedHealthPatternPlan(row)).toBe(true);
    } else if (row.group === 'weekday_vs_weekend_observed') {
      expect(row.exposure).toBe(row.outcome);
      expect(row.alignment).toBe('same_civil_day');
      expect(supportsSelectedHealthPatternPlan(row)).toBe(true);
    } else {
      expect(row.exposure).not.toBe(row.outcome);
    }
    if (row.group !== 'observed_nights')
      expect(row.minimumComparablePairs).toBeGreaterThanOrEqual(
        row.minimumPerGroup * 2,
      );
    expect(
      healthPatternPlanFor(row.exposure, row.outcome, row.alignment, row.group),
    ).toBe(row);
  }
});

test('only actual complete nights with bounded source references can attest a recorded average', () => {
  const recorded = {
    coverage: 'observed' as const,
    planId: recordedSleepPlan.id,
    observationCount: 1,
    selectedReferenceCount: 2,
  };
  expect(eligibleHealthPatternPlans(summary([recorded]))).toEqual([
    recordedSleepPlan,
  ]);
  for (const item of [
    { ...recorded, observationCount: 0 },
    { ...recorded, observationCount: 1.5 },
    { ...recorded, observationCount: 28, selectedReferenceCount: 28 },
    { ...recorded, selectedReferenceCount: 0 },
    { ...recorded, selectedReferenceCount: 113 },
    { ...recorded, planId: first.id },
    claim(recordedSleepPlan.id),
  ])
    expect(eligibleHealthPatternPlans(summary([item]))).toEqual([]);
});

test('many records or many days never hide a comparison of up to 8 weeks', () => {
  const eightWeeks = (item: HealthPatternAvailability) =>
    eligibleHealthPatternPlans({
      status: 'ready',
      window: { ...window, fromInclusive: '2026-09-23T04:00:00Z' },
      availability: [item],
    });
  for (const plan of [first, second]) {
    const daily = claim(plan.id, 27, 28);
    expect(eightWeeks(daily)).toEqual([plan]);
    expect(eightWeeks({ ...daily, selectedReferenceCount: 2000 })).toEqual([
      plan,
    ]);
    // Fewer sources than days cannot open every counted day.
    expect(eightWeeks({ ...daily, selectedReferenceCount: 109 })).toEqual([]);
    expect(eightWeeks(claim(plan.id, 28, 28))).toEqual([]);
  }
});

test('rank is stable for shuffled witnesses and prefers balanced observed comparison', () => {
  const samples = [claim(first.id, 3, 12), claim(second.id, 5, 5)];
  expect(eligibleHealthPatternPlans(summary(samples))).toEqual([second, first]);
  expect(eligibleHealthPatternPlans(summary([...samples].reverse()))).toEqual([
    second,
    first,
  ]);
});

test('missing, sparse, incompatible, duplicate and impossible cohort counts never make suggestions', () => {
  expect(eligibleHealthPatternPlans(summary([]))).toEqual([]);
  expect(eligibleHealthPatternPlans({ status: 'unavailable' })).toEqual([]);
  expect(eligibleHealthPatternPlans({ status: 'cancelled' })).toEqual([]);
  const invalid: HealthPatternAvailability[] = [
    claim(first.id, 1, 9),
    claim(first.id, 100, 100),
    claim(first.id, 0, 9),
    { ...claim(first.id), coverage: 'non_comparable' },
    { ...claim(first.id), comparablePairs: 2 },
  ];
  for (const item of invalid)
    expect(eligibleHealthPatternPlans(summary([item]))).toEqual([]);
  expect(
    eligibleHealthPatternPlans(summary([claim(first.id), claim(first.id)])),
  ).toEqual([]);
});

test('a supported novel tuple is allowed only with the same summary proof and without origin preference', () => {
  const novel = healthPatternPlanFor(
    'first-recorded-meal-clock',
    'steps',
    'same_civil_day',
    'earlier_vs_later_observed',
  )!;
  expect(novel).toBeDefined();
  expect(HEALTH_PATTERN_CATALOG).not.toContain(novel);
  expect(healthPatternPlanById(novel.id)).toBe(novel);
  expect(eligibleHealthPatternPlans(summary([claim(novel.id)]))).toEqual([]);
  expect(
    eligibleHealthPatternPlans(summary([claim(first.id), claim(novel.id)]), [
      first,
      novel,
    ]),
  ).toEqual([first, novel]);
  expect(
    eligibleHealthPatternPlans(summary([claim(first.id)]), [novel]),
  ).toEqual([first]);
  expect(
    healthPatternPlanFor(
      'unverified-symptom',
      'steps',
      'same_civil_day',
      'earlier_vs_later_observed',
    ),
  ).toBeUndefined();
  expect(
    healthPatternPlanFor(
      'steps',
      'first-recorded-meal-clock',
      'same_civil_day',
      'earlier_vs_later_observed',
    ),
  ).toBeUndefined();
  expect(
    healthPatternPlanFor(
      'first-recorded-meal-clock',
      'steps',
      'same_civil_day',
      'lower_vs_upper_observed',
    ),
  ).toBeUndefined();
});
