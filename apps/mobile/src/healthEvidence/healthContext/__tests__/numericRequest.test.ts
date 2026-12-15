import {
  healthNumericToolSchema,
  parseHealthNumericRequests,
} from '../numericRequest';

test('the compact descriptor includes both exclusive-end calendar ranges and normalizes the same as typed callers', () => {
  const legacy = {
    comparison: {
      before: { fromDate: '2025-01-01', toDateExclusive: '2025-01-08' },
      after: { fromDate: '2025-01-09', toDateExclusive: '2025-01-16' },
    },
    threshold: {
      concept: 'sleep_asleep',
      unit: 'min',
      operator: 'gte',
      value: 360,
    },
  };
  expect(healthNumericToolSchema()).toMatchObject({
    type: 'string',
    description: expect.stringContaining(
      'beforeStart,beforeEnd,afterStart,afterEnd',
    ),
  });
  expect(
    parseHealthNumericRequests(
      'diff:2025-01-01,2025-01-08,2025-01-09,2025-01-16;count:sleep_asleep,min,gte,360',
    ),
  ).toEqual(legacy);
  expect(parseHealthNumericRequests(legacy)).toEqual(legacy);
});

test.each([
  'diff:2025-01-01,2025-01-10,2025-01-09,2025-01-16',
  'diff:2025-01-01,2025-01-08,2025-02-30,2025-04-01',
  'diff:2025-01-01,2025-01-08,2025-01-16,2025-01-09',
  'diff:2025-01-01,2025-01-08,2025-01-09',
  'count:sleep_asleep,min,gte,NaN',
  'count:sleep_asleep,min,gte,1e99999',
  'count:sleep_asleep,min,gte,0x10',
  'count:sleep_asleep,min,between,2',
  'count:sleep_asleep,min,gt,6;count:sleep_asleep,min,lt,9',
])(
  'rejects malformed, overlapping, reversed, or nonfinite compact input: %s',
  input => {
    expect(parseHealthNumericRequests(input)).toBeUndefined();
  },
);
