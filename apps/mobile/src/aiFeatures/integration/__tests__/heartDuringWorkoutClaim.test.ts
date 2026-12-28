import { heartDuringWorkoutClaim } from '../heartDuringWorkoutClaim';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';

const start = '2035-01-01T08:00:00Z';
const end = '2035-01-01T08:30:00Z';
const workout = {
  kind: 'health_observation',
  record: {
    ...calendarTestObservation,
    id: 'workout',
    concept: 'workout_duration',
    effectiveAt: start,
    endedAt: end,
    value: { kind: 'quantity', amount: 30, unit: 'min' },
    workout: { activityType: 37, activityName: 'running' },
  },
} as const;
const pulse = (effectiveAt: string, id = 'pulse', amount = 72) =>
  ({
    kind: 'health_observation',
    record: {
      ...calendarTestObservation,
      id,
      concept: 'heart_rate',
      effectiveAt,
      endedAt: undefined,
      value: { kind: 'quantity', amount, unit: 'count/min' },
    },
  }) as const;
const window = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-01T12:00:00Z',
  timeZone: 'UTC',
};
const source = (recordId: string) => ({
  source: 'health_observation' as const,
  recordId,
});
const inside = pulse('2035-01-01T08:15:00Z');
type Value = Parameters<typeof heartDuringWorkoutClaim>[0][number];
const claims = (
  values: readonly Value[],
  chosen: readonly number[] = [0],
  dataWindow: Parameters<typeof heartDuringWorkoutClaim>[3] = window,
) =>
  heartDuringWorkoutClaim(
    values,
    values.map(value => source(value.record.id)) as never,
    chosen,
    dataWindow,
  );
const sentence = {
  text: '심박을 측정한 시각(08:15)은 기록된 운동 구간(08:00–08:30)에 들어 있어요.',
  sourceReferences: [source('pulse'), source('workout')],
};

test('a chosen heart rate inside a recorded workout gives one sentence with both sources', () => {
  expect(claims([inside, workout])).toEqual([sentence]);
  expect(claims([workout, inside], [1])).toEqual([sentence]);
  // Choosing the workout as well does not change the sentence.
  expect(claims([inside, workout], [1, 0])).toEqual([sentence]);
  // The start belongs to the workout and the end does not.
  expect(claims([pulse(start), workout])).toHaveLength(1);
  expect(claims([pulse(end), workout])).toEqual([]);
});

test('several chosen heart rates still give one sentence, for the first in the reply', () => {
  const later = pulse('2035-01-01T08:20:00Z', 'later', 90);
  expect(claims([inside, later, workout], [1, 0])).toEqual([
    {
      text: '심박을 측정한 시각(08:20)은 기록된 운동 구간(08:00–08:30)에 들어 있어요.',
      sourceReferences: [source('later'), source('workout')],
    },
  ]);
});

test.each<[string, readonly Value[], readonly number[]]>([
  ['the reply did not choose the heart rate', [inside, workout], [1]],
  ['nothing was chosen', [inside, workout], []],
  ['before the workout', [pulse('2035-01-01T07:59:59Z'), workout], [0]],
  ['minutes after the workout', [pulse('2035-01-01T08:35:00Z'), workout], [0]],
  ['no workout', [inside], [0]],
  [
    'two values for the same instant',
    [inside, pulse('2035-01-01T08:15:00Z', 'alternate', 80), workout],
    [0],
  ],
  [
    'a period instead of one instant',
    [
      {
        ...inside,
        record: { ...inside.record, endedAt: '2035-01-01T08:16:00Z' },
      },
      workout,
    ],
    [0],
  ],
  [
    'another measurement than heart rate',
    [
      {
        ...inside,
        record: { ...inside.record, concept: 'resting_heart_rate' },
      },
      workout,
    ],
    [0],
  ],
  [
    'an urgent blood pressure of the same day',
    [
      inside,
      workout,
      {
        ...inside,
        record: {
          ...inside.record,
          id: 'pressure',
          concept: 'blood_pressure_systolic',
          value: { kind: 'quantity', amount: 190, unit: 'mmHg' },
        },
      },
    ],
    [0],
  ],
  [
    // Both would print as 08:29, which reads as the exclusive end.
    'a time that prints like the end of the workout',
    [
      pulse('2035-01-01T08:29:10Z'),
      {
        ...workout,
        record: { ...workout.record, endedAt: '2035-01-01T08:29:50Z' },
      },
    ],
    [0],
  ],
])('no sentence: %s', (_, values, chosen) => {
  expect(claims(values, chosen)).toEqual([]);
});

test('no sentence without a day window or for a workout that ends after it', () => {
  expect(claims([inside, workout], [0], null)).toEqual([]);
  expect(
    claims([inside, workout], [0], { ...window, toExclusive: end }),
  ).toEqual([]);
});

test('a host that cannot print the times leaves the sentence out and does not fail the report', () => {
  const NativeDateTimeFormat = Intl.DateTimeFormat;
  const clock = jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation((locale, options) => {
      if (options?.timeZoneName === 'shortOffset')
        throw new RangeError('Unsupported formatter');
      return new NativeDateTimeFormat(locale, options);
    });
  try {
    expect(claims([inside, workout])).toEqual([]);
  } finally {
    clock.mockRestore();
  }
});
