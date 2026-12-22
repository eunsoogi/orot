import {
  healthPatternPlanFor,
  recordedSleepPlan,
} from '../healthPatternCatalog';
import {
  healthPatternQuestionCategory,
  selectHealthPatternQuestions,
} from '../healthPatternQuestionSelection';

const plan = healthPatternPlanFor;
const systolic = plan(
  'asleep-duration',
  'systolic-pressure',
  'following_civil_day',
  'lower_vs_upper_observed',
)!;
const diastolic = plan(
  'bedtime-clock',
  'diastolic-pressure',
  'following_civil_day',
  'earlier_vs_later_observed',
)!;
const steps = plan(
  'asleep-duration',
  'steps',
  'following_civil_day',
  'lower_vs_upper_observed',
)!;
const exercise = plan(
  'asleep-duration',
  'workout-sessions',
  'following_civil_day',
  'lower_vs_upper_observed',
)!;
const heart = plan(
  'asleep-duration',
  'resting-heart-rate',
  'following_civil_day',
  'lower_vs_upper_observed',
)!;
const weight = plan(
  'asleep-duration',
  'body-mass',
  'following_civil_day',
  'lower_vs_upper_observed',
)!;
const meal = plan(
  'first-recorded-meal-clock',
  'steps',
  'same_civil_day',
  'earlier_vs_later_observed',
)!;
const local = [systolic, steps, exercise, heart, weight];

test('keeps one best representative even if a stronger generated plan uses a different measurement or timing', () => {
  expect(healthPatternQuestionCategory(diastolic)).toBe(
    healthPatternQuestionCategory(systolic),
  );
  expect(
    selectHealthPatternQuestions(
      local,
      [diastolic, ...local, meal],
      new Set([diastolic.id, meal.id]),
    ),
  ).toEqual([diastolic, steps, exercise, heart, meal]);
});

test('keeps the best five local choices, fills three distinct categories when available, and never fabricates', () => {
  expect(selectHealthPatternQuestions([systolic, diastolic, ...local])).toEqual(
    local,
  );
  expect(
    selectHealthPatternQuestions([systolic, diastolic, steps, exercise]),
  ).toEqual([systolic, steps, exercise]);
  // Sleep duration and bedtime are different measurements, so both can be asked.
  expect(selectHealthPatternQuestions([systolic, diastolic])).toEqual([
    systolic,
    diastolic,
  ]);
  expect(selectHealthPatternQuestions([])).toEqual([]);
});

const weekpart = (metric: Parameters<typeof plan>[0]) =>
  plan(metric, metric, 'same_civil_day', 'weekday_vs_weekend_observed')!;
const duration = weekpart('asleep-duration');
const bedtime = weekpart('bedtime-clock');
const wake = weekpart('wake-clock');

test('one category is filled to three with other measurements in rank order', () => {
  const three = [duration, bedtime, wake];
  expect(
    selectHealthPatternQuestions([duration, recordedSleepPlan, bedtime, wake]),
  ).toEqual(three);
  // The menu selects again from its own choices, which must not change them.
  expect(selectHealthPatternQuestions(three)).toEqual(three);
  expect(
    selectHealthPatternQuestions([
      weekpart('workout-start-clock'),
      weekpart('workout-end-clock'),
      weekpart('workout-sessions'),
      weekpart('workout-active-minutes'),
    ]),
  ).toHaveLength(3);
});

test('two categories stay first and one more measurement fills the third place', () => {
  const filled = [duration, weekpart('steps'), bedtime];
  expect(
    selectHealthPatternQuestions([duration, bedtime, wake, weekpart('steps')]),
  ).toEqual(filled);
  expect(selectHealthPatternQuestions(filled)).toEqual(filled);
});

test('two readings of one measurement leave the list short instead of filling it', () => {
  const pressure = weekpart('systolic-pressure');
  const active = weekpart('workout-active-minutes');
  expect(
    selectHealthPatternQuestions([
      pressure,
      weekpart('diastolic-pressure'),
      active,
      weekpart('workout-elapsed-minutes'),
    ]),
  ).toEqual([pressure, active]);
  expect(selectHealthPatternQuestions([duration, recordedSleepPlan])).toEqual([
    duration,
  ]);
  expect(selectHealthPatternQuestions([recordedSleepPlan])).toEqual([
    recordedSleepPlan,
  ]);
});

test('reversed grouping cannot turn the same health relationship into a second question', () => {
  const original = plan(
    'body-mass',
    'systolic-pressure',
    'same_civil_day',
    'lower_vs_upper_observed',
  )!;
  const reverse = plan(
    'systolic-pressure',
    'body-mass',
    'same_civil_day',
    'lower_vs_upper_observed',
  )!;
  expect(original.id).not.toBe(reverse.id);
  expect(selectHealthPatternQuestions([original, reverse])).toEqual([original]);
});
