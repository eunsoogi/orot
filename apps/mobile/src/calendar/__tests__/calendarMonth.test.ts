import { NativeModules } from 'react-native';
import {
  calendarEventDayRange,
  calendarMonthGrid,
  calendarQueryWindow,
  calendarWeekdays,
  formatCalendarDate,
  formatCalendarMonth,
} from '../calendarMonth';
import type { CalendarEvent } from '../types';

function event(
  effectiveAt: string,
  endsAt: string,
  overrides: Partial<CalendarEvent['calendarEventSnapshot']> = {},
): CalendarEvent {
  return {
    calendarEventIdentifier: 'event-1',
    effectiveAt,
    endsAt,
    calendarEventSnapshot: {
      title: 'Clinic visit',
      timeZoneIdentifier: 'Asia/Seoul',
      isAllDay: false,
      occurrenceDate: null,
      isDetached: false,
      recurrenceRules: [],
      ...overrides,
    },
  };
}

describe('calendar month date model', () => {
  it('places a timed event across a month boundary in its stored timezone', () => {
    expect(
      calendarEventDayRange(
        event('2035-05-31T14:00:00.000Z', '2035-05-31T15:30:00.000Z'),
      ),
    ).toEqual({ startDay: '2035-05-31', endDay: '2035-06-01' });
  });

  it('treats an all-day end as exclusive on the calendar date', () => {
    expect(
      calendarEventDayRange(
        event('2035-06-01T15:00:00.000Z', '2035-06-03T15:00:00.000Z', {
          isAllDay: true,
        }),
      ),
    ).toEqual({ startDay: '2035-06-02', endDay: '2035-06-03' });
  });

  it('keeps floating event dates independent of the device timezone', () => {
    const floating = event(
      '2035-06-01T15:00:00.000Z',
      '2035-06-02T16:00:00.000Z',
      {
        timeZoneIdentifier: null,
        floatingStartAt: '2035-06-02T23:30:00.000',
        floatingEndAt: '2035-06-03T00:30:00.000',
      },
    );
    expect(calendarEventDayRange(floating)).toEqual({
      startDay: '2035-06-02',
      endDay: '2035-06-03',
    });
  });

  it('keeps the exclusive end and civil dates across a DST jump', () => {
    const visit = event(
      '2026-03-08T04:30:00.000Z',
      '2026-03-09T04:00:00.000Z',
      { timeZoneIdentifier: 'America/New_York' },
    );
    const expected = { startDay: '2026-03-07', endDay: '2026-03-08' };
    expect(calendarEventDayRange(visit)).toEqual(expected);
    expect(calendarEventDayRange(visit)).toEqual(expected);
  });

  it('builds adjacent month cells across the year boundary', () => {
    const december = calendarMonthGrid(2035, 11);

    expect(december).toContainEqual({
      dateKey: '2035-12-31',
      dayNumber: 31,
      belongsToMonth: true,
    });
    expect(december).toContainEqual({
      dateKey: '2036-01-01',
      dayNumber: 1,
      belongsToMonth: false,
    });
    expect(formatCalendarMonth(2036, 0)).toBe('2036년 1월');
  });

  it('bounds the upcoming-event lookup to one local calendar year', () => {
    const start = new Date(2036, 1, 29, 12, 30);

    expect(calendarQueryWindow(start)).toEqual({
      startDay: '2036-02-29',
      endDay: '2037-02-28',
    });
  });
});

describe('calendar display follows iPhone language, not its Region', () => {
  const original = NativeModules.EventKitCalendarModule;
  afterEach(() => {
    NativeModules.EventKitCalendarModule = original;
  });

  it('keeps Korean month, date and weekdays with a Korean language tag from a US Region phone', () => {
    NativeModules.EventKitCalendarModule = { calendarDisplayLanguage: 'ko-US' };

    expect(formatCalendarMonth(2026, 11)).toBe('2026년 12월');
    expect(formatCalendarMonth(2027, 0)).toBe('2027년 1월');
    expect(formatCalendarDate('2027-01-01')).toBe('2027년 1월 1일');
    expect(calendarWeekdays()).toEqual([
      '일',
      '월',
      '화',
      '수',
      '목',
      '금',
      '토',
    ]);
  });

  it('uses legitimate English on an English language phone with Korean Region', () => {
    NativeModules.EventKitCalendarModule = { calendarDisplayLanguage: 'en-KR' };

    expect(formatCalendarMonth(2027, 0)).toBe('January 2027');
    expect(formatCalendarDate('2027-01-01')).toBe('January 1, 2027');
    expect(calendarWeekdays()).toEqual([
      'Sun',
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
    ]);
  });

  it('keeps the existing fallback when the native language witness is absent or invalid', () => {
    NativeModules.EventKitCalendarModule = { calendarDisplayLanguage: '!!!' };
    expect(formatCalendarMonth(2027, 0)).toBe('2027년 1월');
    NativeModules.EventKitCalendarModule = undefined;
    expect(formatCalendarMonth(2027, 0)).toBe('2027년 1월');
  });
});
