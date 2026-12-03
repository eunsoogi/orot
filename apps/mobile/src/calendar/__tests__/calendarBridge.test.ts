import { createCalendarBridge } from '../calendarBridge';
import type { EventKitCalendarBridge } from '../types';
import type { CalendarEvent } from '../types';

// The app's TS target is React Native; these narrow declarations describe Jest's host-only readback.
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join } = require('node:path') as { join(...parts: string[]): string };

test('native queries have no row cap and bridge reads preserve 137 events and coverage', async () => {
  const event: CalendarEvent = {
    calendarEventIdentifier: 'synthetic',
    effectiveAt: '2035-06-02T00:00:00.000Z',
    endsAt: '2035-06-02T01:00:00.000Z',
    calendarEventSnapshot: {
      title: 'Synthetic visit',
      timeZoneIdentifier: 'Asia/Seoul',
      isAllDay: false,
      occurrenceDate: null,
      isDetached: false,
      recurrenceRules: [],
    },
  };
  const result = {
    access: 'fullAccess' as const,
    events: Array.from({ length: 137 }, (_, index) => ({
      ...event,
      calendarEventIdentifier: `synthetic-${index}`,
    })),
    query: {
      fromInclusive: '2035-06-01T00:00:00.000Z',
      toExclusive: '2036-06-01T00:00:00.000Z',
      horizonYears: 1 as const,
      resultLimit: null,
      complete: true,
      omittedEventCount: 0,
    },
  };
  const nativeModule = {
    requestEventAccess: jest.fn(async () => 'fullAccess' as const),
    listUpcomingEvents: jest.fn(async () => result),
    listScheduleUpcomingEvents: jest.fn(async () => result),
    requestAccessAndListUpcomingEvents: jest.fn(async () => result),
    findEvent: jest.fn(async () => ({
      access: 'fullAccess' as const,
      event: null,
    })),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  const bridge = createCalendarBridge(nativeModule);
  expect(await bridge.listUpcomingEvents()).toEqual(result);
  expect(await bridge.requestAccessAndListUpcomingEvents()).toEqual(result);
  const bounds = [
    result.query.fromInclusive,
    result.query.toExclusive,
  ] as const;
  expect(await bridge.listScheduleUpcomingEvents?.(...bounds)).toEqual(result);
  expect(nativeModule.listScheduleUpcomingEvents).toHaveBeenCalledWith(
    ...bounds,
  );

  // This source guard complements bridge behavior; it does not prove EventKit permissions or live data.
  const native = readFileSync(
    join(__dirname, '../../../ios/OrotMobile/EventKitUpcomingEvents.swift'),
    'utf8',
  );
  const query = native.slice(
    native.indexOf('static func upcomingEvents'),
    native.indexOf('static func parseTimestamp'),
  );
  expect(query).not.toMatch(/\.prefix\s*\(/);
  expect(query).toContain('value: 1, to: start');
  expect(query).toContain('"resultLimit": NSNull()');
});

test('exposes separate EventKit consent and lookup calls while retaining the Calendar API', async () => {
  const nativeModule = {
    requestEventAccess: jest.fn(async () => 'fullAccess' as const),
    listUpcomingEvents: jest.fn(async () => ({
      access: 'fullAccess' as const,
      events: [],
    })),
    requestAccessAndListUpcomingEvents: jest.fn(async () => ({
      access: 'fullAccess' as const,
      events: [],
    })),
    findEvent: jest.fn(async () => ({
      access: 'fullAccess' as const,
      event: null,
    })),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  const bridge: EventKitCalendarBridge = createCalendarBridge(nativeModule);

  await bridge.requestEventAccess();
  await bridge.listUpcomingEvents();
  await bridge.requestAccessAndListUpcomingEvents();

  expect(nativeModule.requestEventAccess).toHaveBeenCalledTimes(1);
  expect(nativeModule.listUpcomingEvents).toHaveBeenCalledTimes(1);
  expect(nativeModule.requestAccessAndListUpcomingEvents).toHaveBeenCalledTimes(
    1,
  );
});

test('uses a plain calendar message when the native bridge is unavailable', async () => {
  const bridge = createCalendarBridge(undefined);

  await expect(bridge.listUpcomingEvents()).rejects.toThrow(
    /^Calendar access is unavailable\.$/u,
  );
});

test('range reads use only the explicit query and never request access', async () => {
  const query = jest.fn(async () => ({
    access: 'denied' as const,
    events: [],
  }));
  const request = jest.fn(async () => 'fullAccess' as const);
  const bridge = createCalendarBridge({
    listEventsInRange: query,
    requestEventAccess: request,
    listUpcomingEvents: jest.fn(),
    requestAccessAndListUpcomingEvents: jest.fn(),
    findEvent: jest.fn(),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  });
  const from = '2035-06-01T00:00:00Z';
  const to = '2035-06-02T00:00:00Z';
  expect(await bridge.listEventsInRange(from, to)).toEqual({
    access: 'denied',
    events: [],
  });
  expect(query).toHaveBeenCalledWith(from, to);
  expect(request).not.toHaveBeenCalled();
});

test('source state checks read only authorization and change identity', async () => {
  const state = { access: 'fullAccess' as const, generation: 'synthetic' };
  const native = {
    readEventSourceState: jest.fn(async () => state),
    requestEventAccess: jest.fn(),
    listUpcomingEvents: jest.fn(),
    requestAccessAndListUpcomingEvents: jest.fn(),
    findEvent: jest.fn(),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };

  await expect(
    createCalendarBridge(native).readEventSourceState?.(),
  ).resolves.toEqual(state);
  expect(native.readEventSourceState).toHaveBeenCalledTimes(1);
  expect(native.listUpcomingEvents).not.toHaveBeenCalled();
  expect(native.requestEventAccess).not.toHaveBeenCalled();
});
