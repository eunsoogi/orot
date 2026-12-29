import '../../../../test-support/mocks/localE5Backend';
import '../../../../test-support/mocks/ownedRepositories';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  periodRecords,
  runPatternWithLookup,
} from '../testSupport/healthPatternPeriodRun';
import { pastHistorySearchFixture } from '../testSupport/pastHistorySearchFixture';

let store: Awaited<ReturnType<typeof pastHistorySearchFixture>>;
beforeEach(async () => {
  store = await pastHistorySearchFixture();
});
afterEach(() => store.close());

const seoul = 'Asia/Seoul';
const newYork = 'America/New_York';
const january = ['2034-12-31', '2035-01-01', '2035-01-28', '2035-01-29'];

/** Each period with the day before it, its first and last day and the day after. */
const periods: readonly (readonly [
  name: string,
  timeZone: string,
  fromInclusive: string,
  toExclusive: string,
  days: readonly string[],
])[] = [
  [
    'whole days',
    'UTC',
    '2035-01-01T00:00:00Z',
    '2035-01-29T00:00:00Z',
    january,
  ],
  [
    'whole days',
    seoul,
    '2034-12-31T15:00:00Z',
    '2035-01-28T15:00:00Z',
    january,
  ],
  [
    'whole days',
    newYork,
    '2035-01-01T05:00:00Z',
    '2035-01-29T05:00:00Z',
    january,
  ],
  // From 15:00 on the first day to 09:00 on the last day.
  [
    'parts of a day',
    'UTC',
    '2035-01-01T15:00:00Z',
    '2035-01-28T09:00:00Z',
    january,
  ],
  [
    'parts of a day',
    seoul,
    '2035-01-01T06:00:00Z',
    '2035-01-28T00:00:00Z',
    january,
  ],
  [
    'parts of a day',
    newYork,
    '2035-01-01T20:00:00Z',
    '2035-01-28T14:00:00Z',
    january,
  ],
  [
    'a last day of 23 hours',
    newYork,
    '2035-02-12T05:00:00Z',
    '2035-03-12T04:00:00Z',
    ['2035-02-11', '2035-02-12', '2035-03-11', '2035-03-12'],
  ],
  [
    'a first day of 25 hours',
    newYork,
    '2035-11-04T04:00:00Z',
    '2035-12-02T05:00:00Z',
    ['2035-11-03', '2035-11-04', '2035-12-01', '2035-12-02'],
  ],
];

describe.each(periods)('%s in %s', (_name, timeZone, from, to, days) => {
  const window = { fromInclusive: from, toExclusive: to, timeZone };
  const [, first, last] = days;

  test('takes past health history of its first and last day only', async () => {
    const { history } = periodRecords(store);
    for (const day of days) await history(`합성 이력 ${day}`, day);
    const run = await runPatternWithLookup({ query: '합성 이력', window });
    expect(days.filter(day => run.lookup.includes(`합성 이력 ${day}`))).toEqual(
      [first, last],
    );
    // An entry outside the period has a date, so nothing calls it undated.
    expect(run.gaps).toEqual([]);
    expect(run.outcome.status).toBe('ready');
  });

  test('takes documents by the exam date that was picked', async () => {
    const { document } = periodRecords(store);
    // Picked in another time zone than the one of the period.
    const picked = timeZone === seoul ? newYork : seoul;
    for (const day of days) await document(`합성-${day}.pdf`, day, picked);
    const run = await runPatternWithLookup({
      query: '검진',
      tool: appDataReads.documents,
      window,
    });
    expect(days.filter(day => run.lookup.includes(`합성-${day}.pdf`))).toEqual([
      first,
      last,
    ]);
    expect(run.gaps).toEqual([
      '검사일이 요청한 기간 밖인 관련 의료 문서 2건은 반영하지 않았어요.',
    ]);
    expect(run.outcome.status).toBe('ready');
  });
});
