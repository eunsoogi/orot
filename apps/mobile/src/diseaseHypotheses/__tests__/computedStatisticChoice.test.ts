import { statisticSourcePeriod } from '../computedStatisticChoice';

test('an exact midnight exclusive endpoint does not add the next calendar date', () => {
  const text = statisticSourcePeriod({
    period: {
      fromInclusive: '2026-10-01T00:00:00Z',
      toExclusive: '2026-10-02T00:00:00Z',
      timeZone: 'UTC',
    },
  });
  expect(text).toBe('집계 기간 2026-10-01 ~ 2026-10-01 (UTC).');
});

test('period display includes a partial day after a sub-millisecond exclusive endpoint', () => {
  const text = statisticSourcePeriod({
    period: {
      fromInclusive: '2026-10-01T00:00:00.0005Z',
      toExclusive: '2026-10-02T00:00:00.0005Z',
      timeZone: 'UTC',
    },
  });
  expect(text).toContain('2026-10-01 ~ 2026-10-02');
  expect(text).toContain('하루 중 일부만 포함');
});

test('a nonempty source period within one millisecond is not discarded', () => {
  expect(
    statisticSourcePeriod({
      period: {
        fromInclusive: '2026-10-01T00:00:00.0001Z',
        toExclusive: '2026-10-01T00:00:00.0005Z',
        timeZone: 'UTC',
      },
    }),
  ).toContain('2026-10-01 ~ 2026-10-01');
});
