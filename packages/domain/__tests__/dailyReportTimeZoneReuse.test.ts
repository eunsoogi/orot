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
  const spy = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(((
    locale?: string,
    options?: Intl.DateTimeFormatOptions,
  ) => {
    zones.push(options?.timeZone);
    return new actual(locale, options);
  }) as typeof Intl.DateTimeFormat);
  return { zones, restore: () => spy.mockRestore() };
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
