type CivilDateCase = readonly [
  name: string,
  timeZone: string,
  now: string,
  fromDate: string,
  toDate: string,
  expected?: readonly [fromInclusive: string, toExclusive: string],
];

export const visitCivilDateCases: readonly CivilDateCase[] = [
  // UTC normalizes September 31 to the otherwise-readable October 1.
  ['rollover both', 'UTC', '2026-10-05T12:00:00Z', '2026-09-31', '2026-09-31'],
  ['rollover start', 'UTC', '2026-10-05T12:00:00Z', '2026-09-31', '2026-10-01'],
  [
    'rollover end',
    'Asia/Seoul',
    '2026-05-05T12:00:00Z',
    '2026-04-30',
    '2026-04-31',
  ],
  [
    'non-leap February',
    'Asia/Seoul',
    '2026-03-05T12:00:00Z',
    '2026-02-29',
    '2026-03-01',
  ],
  ['invalid month', 'UTC', '2026-10-05T12:00:00Z', '2026-00-01', '2026-01-01'],
  ['future', 'UTC', '2026-10-05T12:00:00Z', '2026-10-06', '2026-10-06'],
  ['lookback', 'UTC', '2026-10-05T12:00:00Z', '2025-10-04', '2025-10-04'],
  [
    'ordinary',
    'UTC',
    '2026-10-05T12:00:00Z',
    '2026-10-02',
    '2026-10-03',
    ['2026-10-02T00:00:00.000Z', '2026-10-04T00:00:00.000Z'],
  ],
  [
    'leap day',
    'Asia/Seoul',
    '2024-03-05T12:00:00Z',
    '2024-02-29',
    '2024-02-29',
    ['2024-02-28T15:00:00.000Z', '2024-02-29T15:00:00.000Z'],
  ],
  [
    'spring DST',
    'America/New_York',
    '2026-03-15T12:00:00Z',
    '2026-03-08',
    '2026-03-08',
    ['2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
  ],
  [
    'new year',
    'Asia/Seoul',
    '2026-01-05T12:00:00Z',
    '2025-12-31',
    '2026-01-01',
    ['2025-12-30T15:00:00.000Z', '2026-01-01T15:00:00.000Z'],
  ],
];
