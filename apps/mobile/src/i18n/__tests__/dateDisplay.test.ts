import {
  dateDisplayFormatter,
  formatLocaleDate,
  formatLocaleDateTime,
  formatLocaleTime,
} from '../dateDisplay';

const instant = new Date('2024-02-29T15:04:05.000Z');
const date = { year: 'numeric', month: 'long', day: 'numeric' } as const;
const clock = { hour: 'numeric', minute: '2-digit' } as const;
const shortClock = {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
} as const;
const wholeDay = { ...date, weekday: 'short' } as const;
const civil = { calendar: 'gregory', timeZone: 'UTC' } as const;

const constructorFormats: Intl.DateTimeFormatOptions[] = [
  { dateStyle: 'medium', timeStyle: 'short' },
  { ...wholeDay, ...shortClock },
  { ...date, ...shortClock },
  { weekday: 'long', timeZone: 'UTC' },
  { ...civil, year: 'numeric', month: 'long' },
  { ...civil, ...date },
  { ...civil, weekday: 'short' },
  clock,
  shortClock,
  { dateStyle: 'short', timeStyle: 'medium' },
  { ...date, ...clock, timeZoneName: 'short' },
  { ...clock, timeZoneName: 'shortOffset' },
  { ...date, month: 'short' },
  { ...wholeDay, month: 'numeric', ...clock, hour12: true, timeZone: 'UTC' },
  { ...clock, hour12: true, timeZone: 'UTC' },
  { month: 'long', day: 'numeric', timeZone: 'UTC' },
  { ...wholeDay, timeZone: 'UTC' },
];

test.each(['ko-KR', 'en-US'])(
  'keeps date-display constructor formats byte-identical for %s',
  locale => {
    for (const zone of [undefined, 'Asia/Seoul', 'America/New_York']) {
      for (const preset of constructorFormats) {
        const options = { ...preset, timeZone: preset.timeZone ?? zone };
        const original = new Intl.DateTimeFormat(locale, options);
        expect(dateDisplayFormatter(locale, options).format(instant)).toBe(
          original.format(instant),
        );
      }
    }
  },
);

test.each(['ko-KR', 'en-US', undefined])(
  'preserves Date method defaults and invalid dates for %s',
  locale => {
    for (const value of [instant, new Date(NaN)]) {
      for (const options of [
        undefined,
        { timeZone: 'America/New_York' } as const,
      ]) {
        expect(formatLocaleDate(value, locale, options)).toBe(
          value.toLocaleDateString(locale, options),
        );
        expect(formatLocaleTime(value, locale, options)).toBe(
          value.toLocaleTimeString(locale, options),
        );
        expect(formatLocaleDateTime(value, locale, options)).toBe(
          value.toLocaleString(locale, options),
        );
      }
    }
    const dayFields = { ...date, month: 'numeric' } as const;
    const monthDay = { month: 'long', day: 'numeric' } as const;
    const styled = { dateStyle: 'medium', timeStyle: 'short' } as const;
    expect(formatLocaleDate(instant, locale, dayFields)).toBe(
      instant.toLocaleDateString(locale, dayFields),
    );
    expect(formatLocaleDate(instant, locale, monthDay)).toBe(
      instant.toLocaleDateString(locale, monthDay),
    );
    expect(formatLocaleTime(instant, locale, clock)).toBe(
      instant.toLocaleTimeString(locale, clock),
    );
    expect(formatLocaleDateTime(instant, locale, styled)).toBe(
      instant.toLocaleString(locale, styled),
    );
  },
);

test('prints exact Korean and English dates across a stored offset midnight', () => {
  const timeZone = 'Asia/Seoul';
  expect(
    dateDisplayFormatter('ko-KR', { ...date, timeZone }).format(instant),
  ).toBe('2024년 3월 1일');
  expect(
    dateDisplayFormatter('en-US', { ...date, timeZone }).format(instant),
  ).toBe('March 1, 2024');
  expect(
    dateDisplayFormatter('ko-KR', { ...shortClock, timeZone }).format(instant),
  ).toBe('00:04');
  expect(
    dateDisplayFormatter('en-US', {
      ...date,
      timeZone: 'America/New_York',
    }).format(instant),
  ).toBe('February 29, 2024');
});

test('reuses pinned locale and zone but does not freeze device defaults', () => {
  const options = { ...date, timeZone: 'UTC' };
  const cached = dateDisplayFormatter('ko-KR', options);
  expect(dateDisplayFormatter('ko-KR', { ...options })).toBe(cached);
  expect(dateDisplayFormatter('en-US', options)).not.toBe(cached);
  expect(
    dateDisplayFormatter('ko-KR', { ...options, timeZone: 'Asia/Seoul' }),
  ).not.toBe(cached);
  expect(dateDisplayFormatter(undefined, options)).not.toBe(
    dateDisplayFormatter(undefined, options),
  );
  expect(dateDisplayFormatter('ko-KR', date)).not.toBe(
    dateDisplayFormatter('ko-KR', date),
  );
});
