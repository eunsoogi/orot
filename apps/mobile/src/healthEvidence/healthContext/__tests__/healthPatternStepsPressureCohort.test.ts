import { date, points } from '../testSupport/pressurePoints';
import { healthPatternPlanFor } from '../healthPatternCatalog';
import {
  selectedStepsPressureMetric,
  stepsPressureAvailability,
} from '../healthPatternStepsPressureCohort';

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
    2048,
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
      2048,
    ),
  ).toEqual([]);
  steps.set(date(3), { steps: 0, packetCount: 2049 });
  expect(
    stepsPressureAvailability(steps, [high, low], () => true, 2048),
  ).toEqual([]);
});
