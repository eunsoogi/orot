import { localQueryTimestampKey } from '@orot/storage';
import { healthRecordPeriodStart } from '../../healthkit/healthRecordsLibraryModel';
import { applyHealthRecordRange } from '../healthRecordRange';

const seoul = 'Asia/Seoul';
const newYork = 'America/New_York';
// 00:30 on July 15 in Seoul, still July 14 in UTC.
const now = new Date('2026-07-14T15:30:00Z');

test.each([
  ['today', '2026-07-15', '2026-07-14T15:00:00.000Z'],
  ['week', '2026-07-09', '2026-07-08T15:00:00.000Z'],
  ['month', '2026-06-16', '2026-06-15T15:00:00.000Z'],
  ['year', '2025-07-16', '2025-07-15T15:00:00.000Z'],
] as const)(
  '%s covers one local calendar unit that ends with today',
  (kind, from, fromInclusive) => {
    expect(applyHealthRecordRange({ kind }, now, seoul)).toEqual({
      from,
      to: '2026-07-15',
      fromInclusive,
      toInclusive: '2026-07-15T14:59:59.999999999Z',
    });
  },
);

test.each([
  ['month', '2026-03-31T12:00:00Z', '2026-03-01'],
  ['month', '2026-01-15T12:00:00Z', '2025-12-16'],
  ['month', '2028-03-30T12:00:00Z', '2028-03-01'],
  ['year', '2028-02-29T12:00:00Z', '2027-03-01'],
  ['year', '2027-01-01T12:00:00Z', '2026-01-02'],
] as const)(
  '%s ending %s keeps short months and leap days inside the calendar',
  (kind, at, from) => {
    expect(applyHealthRecordRange({ kind }, new Date(at), 'UTC')?.from).toBe(
      from,
    );
  },
);

test.each([
  ['spring change', '2026-03-08', 23],
  ['autumn change', '2026-11-01', 25],
  ['ordinary day', '2026-07-01', 24],
])('a %s day has its real length', (_name, day, hours) => {
  const range = applyHealthRecordRange(
    { kind: 'custom', from: day, to: day },
    now,
    newYork,
  )!;
  const length =
    Date.parse(range.toInclusive.replace('999999999', '999')) -
    Date.parse(range.fromInclusive!);
  expect((length + 1) / 3_600_000).toBe(hours);
});

test('the end day is inclusive to its last stored fraction and no further', () => {
  const { toInclusive } = applyHealthRecordRange(
    { kind: 'custom', from: '2026-12-31', to: '2026-12-31' },
    now,
    seoul,
  )!;
  const end = localQueryTimestampKey(toInclusive);
  expect(localQueryTimestampKey('2026-12-31T23:59:59.9999+09:00') <= end).toBe(
    true,
  );
  expect(localQueryTimestampKey('2027-01-01T00:00:00+09:00') > end).toBe(true);
});

test('all applies no date limit', () => {
  const range = applyHealthRecordRange({ kind: 'all' }, now, seoul)!;
  expect(range).not.toHaveProperty('from');
  expect(range).not.toHaveProperty('fromInclusive');
  expect(
    localQueryTimestampKey('2099-01-01T00:00:00Z') <
      localQueryTimestampKey(range.toInclusive),
  ).toBe(true);
});

test.each([
  ['2026-07-02', '2026-07-01'],
  ['2026-02-30', '2026-03-01'],
  ['2026-07-01', '2026-13-01'],
  ['', '2026-07-01'],
])('refuses %s to %s instead of guessing', (from, to) => {
  expect(
    applyHealthRecordRange({ kind: 'custom', from, to }, now, seoul),
  ).toBeUndefined();
});

test.each([
  ['an ordinary afternoon', '2026-12-22T06:00:00Z', seoul],
  ['a local day ahead of UTC', '2026-07-14T15:30:00Z', seoul],
  ['a local day behind UTC', '2026-08-01T02:00:00Z', newYork],
  ['the end of a longer month', '2026-03-31T12:00:00Z', 'UTC'],
  ['a leap day', '2028-02-29T12:00:00Z', newYork],
  ['a 23 hour first day', '2026-04-07T17:00:00Z', newYork],
  ['a 25 hour day inside the month', '2026-11-20T17:00:00Z', newYork],
  ['a year boundary', '2027-01-01T00:00:00Z', 'UTC'],
])('Health Records starts with the picker on %s', (_name, at, timeZone) => {
  for (const kind of ['month', 'year'] as const)
    expect(healthRecordPeriodStart(kind, at, timeZone)?.toISOString()).toBe(
      applyHealthRecordRange({ kind }, new Date(at), timeZone)?.fromInclusive,
    );
});
