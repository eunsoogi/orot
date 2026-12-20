import { localQueryTimestampKey } from '@orot/storage';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import { overviewSameTimeSteps } from './overviewSameTimeSteps';
import { overviewStepCivilClock } from './overviewStepCivilClock';

test('the same-time comparison can retire at a clock transition with unchanged packets', () => {
  const timeZone = 'America/New_York';
  const start = '2026-03-07T05:00:00.000Z';
  const day = (id: string, date: string, amount: number) => ({
    uncertain: false,
    packets: [
      {
        id,
        from: localQueryTimestampKey(date + 'T05:10:00.000Z'),
        to: localQueryTimestampKey(date + 'T05:25:00.000Z'),
        source: 'synthetic-watch',
        count: amount,
      },
    ],
  });
  const packets = new Map([
    ['2026-03-07', day('priority-yesterday', '2026-03-07', 200)],
    ['2026-03-08', day('priority-today', '2026-03-08', 400)],
  ]);
  const compare = (toExclusive: string) => {
    const window = { fromInclusive: start, toExclusive, timeZone };
    return overviewSameTimeSteps(
      { window, days: healthContextDays(window) },
      packets,
      ['synthetic-watch'],
    );
  };
  expect(compare('2026-03-08T06:59:59.999Z')).toMatchObject({
    previous: 200,
    recent: 400,
  });
  expect(compare('2026-03-08T07:00:00.000Z')).toBeUndefined();
});

test.each([
  ['gap', '2026-03-08T07:00:00.000Z'],
  ['fold', '2026-11-01T06:00:00.000Z'],
] as const)(
  'the local %s expires at its first mismatched millisecond',
  (_case, boundary) => {
    const at = Date.parse(boundary);
    expect(overviewStepCivilClock('America/New_York', at - 1)).toMatchObject({
      priorMatches: true,
      transition: at,
    });
    expect(overviewStepCivilClock('America/New_York', at)).toMatchObject({
      priorMatches: false,
      transition: undefined,
    });
  },
);
