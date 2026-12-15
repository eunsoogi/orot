import { healthPatternPlanFor } from '../healthPatternCatalog';
import {
  selectedStepsPressureMetric,
  stepsPressureAvailability,
} from '../healthPatternStepsPressureCohort';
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

test('qualified recorded zero and seven measured Step days use exactly two aliases per pressure pair', () => {
  const steps = new Map(
    Array.from({ length: 8 }, (_, i) => [
      date(i + 3),
      { steps: 1000 * i, packetCount: 4 },
    ]),
  );
  const entries = stepsPressureAvailability(
    steps,
    [high, low],
    plan => selectedStepsPressureMetric(plan) !== undefined,
  );
  expect(entries).toHaveLength(2);
  expect(entries.every(entry => entry.selectedReferenceCount === 16)).toBe(
    true,
  );
  const selected = healthPatternPlanFor(
    'steps',
    'systolic-pressure',
    'same_civil_day',
    'lower_vs_upper_observed',
  )!;
  expect(selectedStepsPressureMetric(selected)).toBe('systolic-pressure');
  expect(selectedStepsPressureMetric({ ...selected })).toBeUndefined();
  expect(
    stepsPressureAvailability(
      steps,
      [high, { ...low, source: 'healthkit:other' }],
      () => true,
    ),
  ).toEqual([]);
  steps.set(date(3), { steps: 0, packetCount: 2049 });
  expect(stepsPressureAvailability(steps, [high, low], () => true)).toEqual([]);
});
