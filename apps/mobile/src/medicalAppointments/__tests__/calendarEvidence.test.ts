import {
  createCalendarEvidenceBatch,
  readUpcomingCalendarCandidates,
} from '../calendarEvidence';
import type { CalendarBridge, CalendarEvent } from '../../calendar/types';

function event(
  identifier: string,
  overrides: Partial<CalendarEvent> = {},
): CalendarEvent {
  const base: CalendarEvent = {
    calendarEventIdentifier: identifier,
    effectiveAt: '2035-06-02T00:00:00.000Z',
    endsAt: '2035-06-02T01:00:00.000Z',
    calendarEventSnapshot: {
      title: '외래 진료',
      timeZoneIdentifier: 'Asia/Seoul',
      isAllDay: false,
      occurrenceDate: '2035-06-02T00:00:00.000Z',
      isDetached: false,
      recurrenceRules: [],
    },
  };
  return { ...base, ...overrides };
}

function bridge(): CalendarBridge {
  return {
    requestAccessAndListUpcomingEvents: jest.fn(),
    findEvent: jest.fn(),
    addEventStoreListener: jest.fn(() => ({ remove: jest.fn() })),
  };
}

describe('Calendar evidence boundary', () => {
  it('preserves every event beyond 100 and the native one-year coverage', async () => {
    const selected = Array.from({ length: 137 }, (_, index) =>
      event(`calendar-${index}`),
    );
    const query = {
      fromInclusive: '2035-06-01T00:00:00.000Z',
      toExclusive: '2036-06-01T00:00:00.000Z',
      horizonYears: 1 as const,
      resultLimit: null,
      complete: true,
      omittedEventCount: 0,
    };
    const calendar: CalendarBridge = {
      requestAccessAndListUpcomingEvents: jest.fn(async () => ({
        access: 'fullAccess' as const,
        events: selected,
        query,
      })),
      findEvent: jest.fn(),
      addEventStoreListener: jest.fn(() => ({ remove: jest.fn() })),
    };

    await expect(
      readUpcomingCalendarCandidates(calendar),
    ).resolves.toMatchObject({
      access: 'fullAccess',
      events: selected,
      resultLimit: null,
      horizonYears: 1,
      complete: true,
      query,
    });
  });

  it('does not claim complete coverage for an older bridge with no native metadata', async () => {
    const calendar = bridge();
    jest.mocked(calendar.requestAccessAndListUpcomingEvents).mockResolvedValue({
      access: 'fullAccess',
      events: [event('legacy')],
    });
    await expect(
      readUpcomingCalendarCandidates(calendar),
    ).resolves.toMatchObject({
      resultLimit: null,
      horizonYears: 1,
      complete: false,
      query: null,
    });
  });

  it('does not return candidate events without full Calendar access', async () => {
    const calendar: CalendarBridge = {
      requestAccessAndListUpcomingEvents: jest.fn(async () => ({
        access: 'writeOnly' as const,
        events: [event('unreadable-event')],
      })),
      findEvent: jest.fn(),
      addEventStoreListener: jest.fn(() => ({ remove: jest.fn() })),
    };

    await expect(
      readUpcomingCalendarCandidates(calendar),
    ).resolves.toMatchObject({
      access: 'writeOnly',
      events: [],
      complete: false,
    });
  });

  it('keeps event identifiers local while exposing only title and time to the model', () => {
    const selected = event('private-calendar-id-1');
    const batch = createCalendarEvidenceBatch([selected], 0, 0, 1);

    expect(batch.evidence.items).toHaveLength(1);
    expect(batch.evidence.items[0]?.sourceId).toBe('ios-calendar');
    expect(JSON.stringify(batch.evidence.items[0]?.locator)).not.toContain(
      selected.calendarEventIdentifier,
    );
    expect(batch.evidence.items[0]?.content).toContain('외래 진료');
    expect(batch.evidence.items[0]?.content).not.toContain(
      selected.calendarEventIdentifier,
    );
    expect(batch.evidence.coverage[0]).toMatchObject({
      resultLimit: 1,
      returnedCount: 1,
      truncated: false,
    });
  });

  it('refuses to build an oversized or malformed batch', () => {
    const selected = Array.from({ length: 9 }, (_, index) =>
      event(`event-${index + 1}`),
    );

    expect(() => createCalendarEvidenceBatch(selected, 0, 0, 2)).toThrow(
      RangeError,
    );
    expect(() => createCalendarEvidenceBatch([selected[0]!], 0, 1, 1)).toThrow(
      RangeError,
    );
  });
});
