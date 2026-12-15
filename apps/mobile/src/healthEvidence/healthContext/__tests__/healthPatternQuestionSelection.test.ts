import { healthPatternPlanFor } from '../healthPatternCatalog';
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
  expect(selectHealthPatternQuestions([systolic, diastolic])).toEqual([
    systolic,
  ]);
  expect(selectHealthPatternQuestions([])).toEqual([]);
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
