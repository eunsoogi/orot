type Domain = typeof import('../src');

/** Each test gets a fresh module so no earlier zone is cached. */
function freshDomain(): Domain {
  let domain: Domain | undefined;
  jest.isolateModules(() => {
    domain = require('../src') as Domain;
  });
  return domain!;
}

function countFormatters() {
  const actual = Intl.DateTimeFormat;
  const zones: (string | undefined)[] = [];
  const locales: (string | undefined)[] = [];
  const spy = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(((
    locale?: string,
    options?: Intl.DateTimeFormatOptions,
  ) => {
    zones.push(options?.timeZone);
    locales.push(locale);
    return new actual(locale, options);
  }) as typeof Intl.DateTimeFormat);
  /** Zones constructed with one locale: `en` resolves names, `en-CA` formats days. */
  const zonesFor = (locale: string) =>
    new Set(zones.filter((_, index) => locales[index] === locale));
  return { zones, zonesFor, restore: () => spy.mockRestore() };
}

afterEach(() => jest.restoreAllMocks());

test('repeated identities and intervals for one zone reuse its resolution and day formatter', () => {
  const domain = freshDomain();
  const expected = {
    identity: domain.createDailyReportIdentity('2026-11-10', 'US/Eastern'),
    interval: domain.dailyReportCalendarInterval('2026-11-10', 'US/Eastern'),
  };
  // The stored canonical name is a separate input from its alias.
  domain.DailyReportIdentitySchema.parse(expected.identity);
  const count = countFormatters();
  for (let index = 0; index < 5; index++) {
    expect(domain.createDailyReportIdentity('2026-11-10', 'US/Eastern')).toEqual(expected.identity);
    expect(domain.dailyReportCalendarInterval('2026-11-10', 'US/Eastern')).toEqual(
      expected.interval,
    );
    expect(domain.DailyReportIdentitySchema.parse(expected.identity)).toEqual(expected.identity);
  }
  expect(count.zones).toEqual([]);
  expect(expected.identity.timeZone).toBe('America/New_York');
  expect(expected.interval).toEqual({
    fromInclusive: '2026-11-10T05:00:00.000Z',
    toExclusive: '2026-11-11T05:00:00.000Z',
  });
});

test('an alias stays rejected as a stored identity zone and an invalid zone is never cached', () => {
  const domain = freshDomain();
  const identity = domain.createDailyReportIdentity('2026-11-10', 'US/Eastern');
  for (let index = 0; index < 2; index++)
    expect(
      domain.DailyReportIdentitySchema.safeParse({
        ...identity,
        timeZone: 'US/Eastern',
        key: 'daily-report:2026-11-10@US/Eastern',
      }).success,
    ).toBe(false);

  const count = countFormatters();
  for (let index = 0; index < 3; index++) {
    expect(domain.dailyReportCalendarInterval('2026-11-10', 'not/a-timezone')).toBeUndefined();
    expect(domain.DailyReportTimeZoneSchema.safeParse('not/a-timezone').success).toBe(false);
  }
  // Every rejection asks the runtime again rather than remembering a failure.
  expect(count.zones).toEqual(Array(6).fill('not/a-timezone'));
});

test('zones beyond the bounded cache still resolve and compute exact days', () => {
  const domain = freshDomain();
  const zones = Intl.supportedValuesOf('timeZone').slice(0, 48);
  const first = zones.map((zone) => domain.dailyReportCalendarInterval('2026-03-08', zone));
  const count = countFormatters();
  const again = zones.map((zone) => domain.dailyReportCalendarInterval('2026-03-08', zone));
  expect(again).toEqual(first);
  // Zones past the bound are recomputed rather than evicting cached ones.
  expect(count.zones.length).toBeGreaterThan(0);
  expect(count.zones).not.toContain(zones[0]);
  expect(first.every((interval) => interval !== undefined)).toBe(true);
});

test('alternating zones that share a region keep their own day bounds', () => {
  const domain = freshDomain();
  // Same date in zones that share a region prefix but not an offset or DST rule.
  const expected: Record<string, [string, string, string]> = {
    'America/New_York': ['2026-03-08', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
    'America/Phoenix': ['2026-03-08', '2026-03-08T07:00:00.000Z', '2026-03-09T07:00:00.000Z'],
    'America/Los_Angeles': ['2026-03-08', '2026-03-08T08:00:00.000Z', '2026-03-09T07:00:00.000Z'],
    'Europe/London': ['2026-11-10', '2026-11-10T00:00:00.000Z', '2026-11-11T00:00:00.000Z'],
    'Europe/Berlin': ['2026-11-10', '2026-11-09T23:00:00.000Z', '2026-11-10T23:00:00.000Z'],
    'Asia/Seoul': ['2026-11-10', '2026-11-09T15:00:00.000Z', '2026-11-10T15:00:00.000Z'],
    'Asia/Kolkata': ['2026-11-10', '2026-11-09T18:30:00.000Z', '2026-11-10T18:30:00.000Z'],
    'Australia/Sydney': ['2026-11-10', '2026-11-09T13:00:00.000Z', '2026-11-10T13:00:00.000Z'],
    'Australia/Adelaide': ['2026-11-10', '2026-11-09T13:30:00.000Z', '2026-11-10T13:30:00.000Z'],
  };
  const order = Object.keys(expected);
  // Interleave regions, then repeat so the second round reads only cached formatters.
  const interleaved = [0, 3, 5, 7, 1, 4, 6, 8, 2].map((index) => order[index]!);
  for (const zone of [...interleaved, ...[...interleaved].reverse()]) {
    const [date, fromInclusive, toExclusive] = expected[zone]!;
    expect({ zone, interval: domain.dailyReportCalendarInterval(date, zone) }).toEqual({
      zone,
      interval: { fromInclusive, toExclusive },
    });
  }
});

test('each zone cache stops growing at its own bound', () => {
  const domain = freshDomain();
  const zones = Intl.supportedValuesOf('timeZone').slice(0, 48);
  for (const zone of zones) domain.dailyReportCalendarInterval('2026-03-08', zone);
  const count = countFormatters();
  for (const zone of zones) domain.dailyReportCalendarInterval('2026-03-08', zone);
  // The first 32 zones stay cached in both caches; only the rest are recomputed.
  const beyondBound = new Set(zones.slice(32));
  expect(count.zonesFor('en')).toEqual(beyondBound);
  expect(count.zonesFor('en-CA')).toEqual(beyondBound);
});
