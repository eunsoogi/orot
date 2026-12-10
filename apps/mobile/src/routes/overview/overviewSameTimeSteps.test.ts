import { localQueryTimestampKey } from '@orot/storage';
import type { OverviewStepReadPlan } from './overviewStepReadPlan';
import { overviewSameTimeSteps } from './overviewSameTimeSteps';

const day = (date: string, next: string, to = '00:00') => ({
  date,
  fromInclusive: `${date}T00:00:00+09:00`,
  toExclusive: `${next}T${to}:00+09:00`,
  partial: date === next,
});
const yesterday = day('2026-11-14', '2026-11-15');
const today = day('2026-11-15', '2026-11-15', '12:00');
const report = {
  days: [yesterday, today],
  window: { timeZone: 'Asia/Seoul' },
} as Pick<OverviewStepReadPlan, 'days' | 'window'>;

const packet = (
  date: string,
  from: string,
  to: string,
  count: number,
  source = 'synthetic-watch',
) => ({
  id: `${date}-${from}`,
  source,
  from: localQueryTimestampKey(`${date}T${from}:00+09:00`),
  to: localQueryTimestampKey(`${date}T${to}:00+09:00`),
  count,
});

const compare = (...previous: ReturnType<typeof packet>[]) =>
  overviewSameTimeSteps(
    report,
    new Map([
      [yesterday.date, { uncertain: false, packets: previous }],
      [
        today.date,
        {
          uncertain: false,
          packets: [packet(today.date, '08:10', '08:40', 120)],
        },
      ],
    ]),
    [],
  );

it('excludes yesterday’s later packets without treating them as today’s missing observations', () => {
  expect(
    compare(
      packet(yesterday.date, '08:10', '08:40', 100),
      packet(yesterday.date, '12:00', '12:10', 900),
    ),
  ).toEqual({
    previous: 100,
    recent: 120,
    previousDate: yesterday.date,
    recentDate: today.date,
  });
});

it('requires evidence for both equal windows and does not divide a packet or compare different devices', () => {
  expect(
    compare(packet(yesterday.date, '12:00', '12:10', 900)),
  ).toBeUndefined();
  expect(
    compare(packet(yesterday.date, '11:58', '12:02', 100)),
  ).toBeUndefined();
  expect(
    compare(packet(yesterday.date, '08:10', '08:40', 100, 'other')),
  ).toBeUndefined();
});
