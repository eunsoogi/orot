const rawWindow = {
  fromInclusive: '2026-01-03T00:00:00.123456+0900',
  toExclusive: '2026-01-05T00:00:00+0900',
  timeZone: 'Asia/Seoul',
};
const canonicalWindow = {
  ...rawWindow,
  fromInclusive: '2026-01-03T00:00:00.123456+09:00',
  toExclusive: '2026-01-05T00:00:00+09:00',
};

const explicit = (window: typeof rawWindow) => ({
  period: { mode: 'explicit', window },
});
const relative = { period: { mode: 'relative', days: 3 } };

export const appleVisitPeriodCases = [
  [
    'Apple basic offset',
    true,
    explicit(rawWindow),
    { window: canonicalWindow },
  ],
  [
    'Apple canonical offset',
    true,
    explicit(canonicalWindow),
    { window: canonicalWindow },
  ],
  [
    'Apple exact minute precision',
    true,
    explicit({
      fromInclusive: '2026-01-03T00:00+0900',
      toExclusive: '2026-01-04T15:00Z',
      timeZone: 'Asia/Seoul',
    }),
    {
      window: {
        fromInclusive: '2026-01-03T00:00:00+09:00',
        toExclusive: '2026-01-04T15:00:00Z',
        timeZone: 'Asia/Seoul',
      },
    },
  ],
  [
    'Apple minute without an offset still rejected',
    true,
    explicit({ ...rawWindow, fromInclusive: '2026-01-03T00:00' }),
    undefined,
  ],
  [
    'non-Apple minute transport variant remains invalid',
    false,
    { window: { ...rawWindow, fromInclusive: '2026-01-03T00:00+0900' } },
    undefined,
  ],
  [
    'Apple native numeric object reaches the same scoped callback',
    true,
    {
      ...relative,
      numeric: {
        threshold: {
          concept: 'sleep_asleep',
          unit: 'min',
          operator: 'gte',
          value: 360,
        },
      },
    },
    {
      days: 3,
      numeric: {
        threshold: {
          concept: 'sleep_asleep',
          unit: 'min',
          operator: 'gte',
          value: 360,
        },
      },
    },
  ],
  [
    'Apple native numeric placeholder never dispatches',
    true,
    { ...relative, numeric: {} },
    undefined,
  ],
  ['Apple relative period', true, relative, { days: 3 }],
  ['Apple omitted period', true, {}, {}],
  ['non-Apple basic offset', false, { window: rawWindow }, undefined],
  [
    'non-Apple canonical offset',
    false,
    { window: canonicalWindow },
    { window: canonicalWindow },
  ],
  ['legacy mixed periods', true, { days: 3, window: rawWindow }, undefined],
  [
    'mixed tagged period',
    true,
    {
      period: { ...relative.period, window: rawWindow },
    },
    undefined,
  ],
  [
    'flat field beside tag',
    true,
    { ...relative, window: rawWindow },
    undefined,
  ],
  ['unknown mode', true, { period: { mode: 'all' } }, undefined],
  ['missing relative value', true, { period: { mode: 'relative' } }, undefined],
  [
    'invalid relative value',
    true,
    {
      period: { mode: 'relative', days: 0 },
    },
    undefined,
  ],
  [
    'invalid reversed period',
    true,
    explicit({
      ...rawWindow,
      toExclusive: rawWindow.fromInclusive,
    }),
    undefined,
  ],
  [
    'Apple date-only explicit field still rejected',
    true,
    explicit({ ...rawWindow, fromInclusive: '2026-01-03' }),
    undefined,
  ],
  [
    'invalid time zone',
    true,
    explicit({
      ...rawWindow,
      timeZone: 'not-an-iana-zone',
    }),
    undefined,
  ],
  [
    'unoffered dose paging',
    true,
    {
      period: {
        mode: 'explicit',
        window: { ...rawWindow, doseHistory: { page: 0, pageSize: 5 } },
      },
    },
    undefined,
  ],
  [
    'unknown top-level field',
    true,
    { ...explicit(rawWindow), extra: true },
    undefined,
  ],
  ['null optional period', true, { period: null }, undefined],
] as const;

/** Refused reads whose period or topics are clear enough to ask for once more. */
export const correctedVisitPeriodCases: ReadonlySet<string> = new Set([
  'Apple minute without an offset still rejected',
  'Apple date-only explicit field still rejected',
  'Apple native numeric placeholder never dispatches',
  'non-Apple minute transport variant remains invalid',
  'non-Apple basic offset',
  'flat field beside tag',
  'invalid time zone',
  'unoffered dose paging',
  'unknown top-level field',
]);
