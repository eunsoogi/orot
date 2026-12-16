/** Stable codes describe distinct questions, never prose paraphrases. */
export const HEALTH_PATTERN_METRICS = {
  'asleep-duration': { unit: 'seconds', shape: 'overnight' },
  'deep-sleep-duration': { unit: 'seconds', shape: 'overnight' },
  'rem-sleep-duration': { unit: 'seconds', shape: 'overnight' },
  'bedtime-clock': { unit: 'local-minute', shape: 'overnight' },
  'wake-clock': { unit: 'local-minute', shape: 'overnight' },
  steps: { unit: 'count', shape: 'civil-day' },
  'workout-active-minutes': { unit: 'minutes', shape: 'civil-day' },
  'workout-elapsed-minutes': { unit: 'minutes', shape: 'civil-day' },
  'workout-sessions': { unit: 'count', shape: 'civil-day' },
  'workout-start-clock': { unit: 'local-minute', shape: 'civil-day' },
  'workout-end-clock': { unit: 'local-minute', shape: 'civil-day' },
  'first-recorded-meal-clock': { unit: 'local-minute', shape: 'civil-day' },
  'last-recorded-meal-clock': { unit: 'local-minute', shape: 'civil-day' },
  'resting-heart-rate': { unit: 'BPM', shape: 'civil-day' },
  'walking-heart-rate': { unit: 'BPM', shape: 'civil-day' },
  'workout-heart-rate': { unit: 'BPM', shape: 'civil-day' },
  'body-mass': { unit: 'kg', shape: 'civil-day' },
  'systolic-pressure': { unit: 'mmHg', shape: 'civil-day' },
  'diastolic-pressure': { unit: 'mmHg', shape: 'civil-day' },
} as const;

export type HealthPatternMetric = keyof typeof HEALTH_PATTERN_METRICS;
type Alignment = 'same_civil_day' | 'following_civil_day' | 'same_night';
type Group =
  | 'lower_vs_upper_observed'
  | 'earlier_vs_later_observed'
  | 'weekday_vs_weekend_observed'
  | 'observed_nights';
export type HealthPatternPlan = Readonly<{
  id: string;
  exposure: HealthPatternMetric;
  outcome: HealthPatternMetric;
  alignment: Alignment;
  group: Group;
  minimumComparablePairs: number;
  minimumPerGroup: number;
}>;

const sleepMetrics = [
  'asleep-duration',
  'deep-sleep-duration',
  'rem-sleep-duration',
  'bedtime-clock',
  'wake-clock',
] as const;
const followingDayMetrics = [
  'steps',
  'workout-active-minutes',
  'workout-elapsed-minutes',
  'workout-sessions',
  'resting-heart-rate',
  'walking-heart-rate',
  'workout-heart-rate',
  'body-mass',
  'systolic-pressure',
  'diastolic-pressure',
] as const;
const beforeBedMetrics = [
  'workout-start-clock',
  'workout-end-clock',
  'workout-active-minutes',
  'workout-elapsed-minutes',
  'steps',
  'first-recorded-meal-clock',
  'last-recorded-meal-clock',
] as const;

function plan(
  exposure: HealthPatternMetric,
  outcome: HealthPatternMetric,
  alignment: Alignment,
): HealthPatternPlan {
  const group =
    HEALTH_PATTERN_METRICS[exposure].unit === 'local-minute'
      ? 'earlier_vs_later_observed'
      : 'lower_vs_upper_observed';
  // These are descriptive cohort sufficiency rules, not clinical thresholds.
  const minimumPerGroup = alignment === 'same_civil_day' ? 4 : 3;
  return Object.freeze({
    id: [alignment, exposure, outcome, group].join(':'),
    exposure,
    outcome,
    alignment,
    group,
    minimumComparablePairs: 2 * minimumPerGroup,
    minimumPerGroup,
  });
}

function singleSeriesPlan(
  metric: HealthPatternMetric,
  group: 'weekday_vs_weekend_observed' | 'observed_nights',
): HealthPatternPlan {
  const base = plan(metric, metric, 'same_civil_day');
  return Object.freeze({
    ...base,
    id: [base.alignment, metric, metric, group].join(':'),
    group,
    // An average has one series and no second cohort to populate.
    minimumComparablePairs: group === 'observed_nights' ? 1 : 2,
    minimumPerGroup: 1,
  });
}
export const recordedSleepPlan = singleSeriesPlan(
  'asleep-duration',
  'observed_nights',
);
const cross = (
  exposure: readonly HealthPatternMetric[],
  outcome: readonly HealthPatternMetric[],
  alignment: Alignment,
) =>
  exposure.flatMap(first =>
    outcome.map(second => plan(first, second, alignment)),
  );

const workoutVolumes = new Set<HealthPatternMetric>([
  'workout-active-minutes',
  'workout-elapsed-minutes',
  'workout-sessions',
]);
const pressures = ['systolic-pressure', 'diastolic-pressure'] as const;
const pressureComponents = new Set<HealthPatternMetric>(pressures);

/** Civil-day association is one canonical direction per unordered pair.
 * Do not pad the catalog with mechanical components of the same measurement. */
const sameDay = followingDayMetrics.flatMap((first, index) =>
  followingDayMetrics
    .slice(index + 1)
    .flatMap(second =>
      (workoutVolumes.has(first) && workoutVolumes.has(second)) ||
      (pressureComponents.has(first) && pressureComponents.has(second))
        ? []
        : [plan(first, second, 'same_civil_day')],
    ),
);

/** Sleep exposure pairs its bedtime date with the following wake/activity date.
 * Same-night plans pair activity or recorded meals with that date's bedtime.
 * A displayed catalog choice alone conveys no eligibility or evidence. */
export const HEALTH_PATTERN_CATALOG: readonly HealthPatternPlan[] =
  Object.freeze([
    ...cross(sleepMetrics, followingDayMetrics, 'following_civil_day'),
    ...cross(['steps'], pressures, 'following_civil_day'),
    ...cross(
      [...workoutVolumes, 'workout-start-clock', 'workout-end-clock'],
      ['steps'],
      'following_civil_day',
    ),
    ...cross([...workoutVolumes], pressures, 'following_civil_day'),
    ...cross(['body-mass'], pressures, 'following_civil_day'),
    ...cross([...workoutVolumes], ['body-mass'], 'following_civil_day'),
    ...cross(['steps'], ['body-mass'], 'following_civil_day'),
    ...cross(
      ['workout-start-clock', 'workout-end-clock'],
      pressures,
      'following_civil_day',
    ),
    ...cross(
      ['workout-start-clock', 'workout-end-clock'],
      ['body-mass'],
      'following_civil_day',
    ),
    ...cross(
      ['asleep-duration', 'bedtime-clock', 'wake-clock'],
      ['workout-start-clock', 'workout-end-clock'],
      'following_civil_day',
    ),
    ...cross(beforeBedMetrics, sleepMetrics, 'same_night'),
    ...cross(
      ['workout-start-clock', 'workout-end-clock'],
      ['steps'],
      'same_civil_day',
    ),
    ...sameDay,
    ...(
      [
        'steps',
        'workout-active-minutes',
        'workout-elapsed-minutes',
        'workout-sessions',
        'workout-start-clock',
        'workout-end-clock',
        'asleep-duration',
        'bedtime-clock',
        'wake-clock',
        'body-mass',
        'systolic-pressure',
        'diastolic-pressure',
      ] as const
    ).map(metric => singleSeriesPlan(metric, 'weekday_vs_weekend_observed')),
    recordedSleepPlan,
  ]);

/** Approved measurement combinations outside the ready-question catalog.
 * A model may propose them, but cannot certify observed source compatibility. */
const novelTimingPlans = cross(
  beforeBedMetrics.filter(
    metric => HEALTH_PATTERN_METRICS[metric].unit === 'local-minute',
  ),
  followingDayMetrics,
  'same_civil_day',
).filter(
  value =>
    value.outcome !== 'steps' ||
    (value.exposure !== 'workout-start-clock' &&
      value.exposure !== 'workout-end-clock'),
);
const supported = Object.freeze([
  ...HEALTH_PATTERN_CATALOG,
  ...novelTimingPlans,
  // Grouping by observed systolic pressure asks a different question from
  // grouping by body mass, even though the admitted civil points are shared.
  plan('systolic-pressure', 'body-mass', 'same_civil_day'),
]);
const byId = new Map(supported.map(value => [value.id, value]));
export const healthPatternPlanById = (id: string) => byId.get(id);

/** Map a proposed typed tuple to the same closed app plan independent of origin. */
export function healthPatternPlanFor(
  exposure: unknown,
  outcome: unknown,
  alignment: unknown,
  group: unknown,
) {
  if (
    typeof exposure !== 'string' ||
    typeof outcome !== 'string' ||
    typeof alignment !== 'string' ||
    typeof group !== 'string'
  )
    return undefined;
  const agreed = healthPatternPlanById(
    [alignment, exposure, outcome, group].join(':'),
  );
  return agreed?.exposure === exposure &&
    agreed.outcome === outcome &&
    agreed.alignment === alignment &&
    agreed.group === group
    ? agreed
    : undefined;
}
