import { renderTypedDailyReportClaims } from '../typedDailyReportInterpretation';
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
const pulse = (effectiveAt: string) =>
  ({
    kind: 'health_observation',
    record: {
      ...calendarTestObservation,
      id: 'pulse',
      concept: 'heart_rate',
      effectiveAt,
      endedAt: undefined,
      value: { kind: 'quantity', amount: 72, unit: 'count/min' },
    },
  }) as const;
const window = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-01T12:00:00Z',
  timeZone: 'UTC',
};
const row = (recordId: string) => ({
  source: 'health_observation' as const,
  recordId,
});
const inside = pulse('2035-01-01T08:15:00Z');
const selection = {
  kind: 'interpretation' as const,
  text: 'model prose',
  sourceReferences: [row('pulse'), row('workout')],
};

test('persisted interpretation requires an exact nonconflicting pulse/workout overlap', () => {
  expect(
    renderTypedDailyReportClaims([selection], [inside, workout], window),
  ).toEqual([
    {
      ...selection,
      text: '심박을 측정한 시각(08:15)은 기록된 운동 구간(08:00–08:30)에 들어 있어요.',
    },
  ]);
  expect(
    renderTypedDailyReportClaims([selection], [pulse(end), workout], window),
  ).toEqual([]);
  expect(
    renderTypedDailyReportClaims(
      [selection],
      [pulse('2035-01-01T07:59:59Z'), workout],
      window,
    ),
  ).toEqual([]);
  expect(
    renderTypedDailyReportClaims([selection], [inside, workout], {
      ...window,
      toExclusive: end,
    }),
  ).toEqual([]);
  expect(renderTypedDailyReportClaims([selection], [inside], window)).toEqual(
    [],
  );
  const alternate = {
    ...inside,
    record: {
      ...inside.record,
      id: 'alternate',
      value: { ...inside.record.value, amount: 80 },
    },
  };
  expect(
    renderTypedDailyReportClaims(
      [selection],
      [inside, alternate, workout],
      window,
    ),
  ).toEqual([]);
});

test('an exact point rounded to the exclusive end minute is not printed', () => {
  expect(
    renderTypedDailyReportClaims(
      [selection],
      [
        pulse('2035-01-01T08:29:10Z'),
        {
          ...workout,
          record: { ...workout.record, endedAt: '2035-01-01T08:29:50Z' },
        },
      ],
      window,
    ),
  ).toEqual([]);
});

test('an unsupported formatter omits optional text and preserves reviewed action', () => {
  const reviewed = {
    ...selection,
    kind: 'action' as const,
    text: '검토된 안내',
  };
  const NativeDateTimeFormat = Intl.DateTimeFormat;
  const clock = jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation((locale, options) => {
      if (options?.timeZoneName === 'shortOffset')
        throw new RangeError('Unsupported formatter');
      return new NativeDateTimeFormat(locale, options);
    });
  try {
    expect(
      renderTypedDailyReportClaims(
        [selection, reviewed],
        [inside, workout],
        window,
      ),
    ).toEqual([reviewed]);
  } finally {
    clock.mockRestore();
  }
});
