import {
  reportingInstantAtOrBefore,
  sameReportingInstant,
  validPeriod,
} from '../anthropicReportingPeriod';

test('same exact reporting instant may have an equivalent timezone offset and trailing zero precision', () => {
  expect(
    sameReportingInstant(
      '2026-12-02T00:00:00.123456Z',
      '2026-12-02T09:00:00.123456000+09:00',
    ),
  ).toBe(true);
  expect(
    sameReportingInstant(
      '2026-12-02T00:00:00.123456Z',
      '2026-12-02T09:00:00.123457+09:00',
    ),
  ).toBe(false);
  expect(
    sameReportingInstant('2026-11-31T00:00:00Z', '2026-12-01T00:00:00Z'),
  ).toBe(false);
});

test('future precision beyond the observed millisecond is not available yet', () => {
  const now = Date.parse('2026-12-24T04:00:00Z');
  expect(
    reportingInstantAtOrBefore('2026-12-24T04:00:00.000000000Z', now),
  ).toBe(true);
  expect(
    reportingInstantAtOrBefore('2026-12-24T04:00:00.000000001Z', now),
  ).toBe(false);
  expect(
    validPeriod(
      {
        startingAt: '2026-12-01T00:00:00.000001Z',
        endingAt: '2026-12-24T04:00:00Z',
      },
      now,
    ),
  ).toBe(false);
});
