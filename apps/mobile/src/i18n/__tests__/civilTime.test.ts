import {
  civilTimeFormatter,
  deviceTimeZone,
  supportedDateLocales,
} from '../civilTime';

afterEach(() => jest.restoreAllMocks());

test('formats in the requested zone with the given fields only', () => {
  const options = {
    timeZone: 'Asia/Seoul',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  } as const;
  const instant = new Date('2026-01-01T15:30:00.000Z');
  expect(civilTimeFormatter('en-GB', options).format(instant)).toBe(
    new Intl.DateTimeFormat('en-GB', options).format(instant),
  );
  expect(civilTimeFormatter('en-GB', options).format(instant)).toBe('00:30');
});

test('keeps no formatter, so callers own their caches', () => {
  const options = { timeZone: 'UTC' };
  expect(civilTimeFormatter('en', options)).not.toBe(
    civilTimeFormatter('en', options),
  );
});

test('passes invalid zones and locales through as the original errors', () => {
  expect(() => civilTimeFormatter('en', { timeZone: 'Not/AZone' })).toThrow(
    RangeError,
  );
  expect(() => supportedDateLocales('not a tag')).toThrow(RangeError);
  expect(supportedDateLocales('en-GB')).toEqual(['en-GB']);
});

test('reads the device zone on every call', () => {
  const actual = Intl.DateTimeFormat;
  const zones = ['Asia/Seoul', 'America/New_York'];
  jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation(() => new actual('en', { timeZone: zones.shift() }));
  expect([deviceTimeZone(), deviceTimeZone()]).toEqual([
    'Asia/Seoul',
    'America/New_York',
  ]);
});
