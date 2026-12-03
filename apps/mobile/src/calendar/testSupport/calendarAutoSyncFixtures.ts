import type { CalendarAutoSyncController } from '../calendarAutoSync';
import type {
  CalendarBridge,
  CalendarEvent,
  UpcomingCalendarEvents,
} from '../types';

export function event(identifier: string): CalendarEvent {
  return {
    calendarEventIdentifier: identifier,
    effectiveAt: '2035-06-02T00:00:00.000Z',
    endsAt: '2035-06-02T01:00:00.000Z',
    calendarEventSnapshot: {
      title: identifier,
      timeZoneIdentifier: 'Asia/Seoul',
      isAllDay: false,
      occurrenceDate: null,
      isDetached: false,
      recurrenceRules: [],
    },
  };
}

export function fullAccess(...events: CalendarEvent[]): UpcomingCalendarEvents {
  return { access: 'fullAccess', events };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => {
    resolve = accept;
  });
  return { promise, resolve };
}

export function bridge(overrides: Partial<CalendarBridge> = {}) {
  let eventStoreListener: (() => void) | undefined;
  const value: CalendarBridge = {
    listUpcomingEvents: jest.fn(async () => fullAccess()),
    requestEventAccess: jest.fn(async () => 'notDetermined' as const),
    requestAccessAndListUpcomingEvents: jest.fn(async () => fullAccess()),
    findEvent: jest.fn(async () => ({
      access: 'fullAccess' as const,
      event: null,
    })),
    addEventStoreListener: jest.fn(listener => {
      eventStoreListener = listener;
      return { remove: jest.fn() };
    }),
    ...overrides,
  };
  return {
    value,
    emitEventStoreChange: () => eventStoreListener?.(),
  };
}

export function waitForEvents(
  controller: CalendarAutoSyncController,
  identifier: string,
): Promise<void> {
  if (
    controller
      .getSnapshot()
      .events.some(item => item.calendarEventIdentifier === identifier)
  ) {
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const unsubscribe = controller.subscribe(() => {
      if (
        controller
          .getSnapshot()
          .events.some(item => item.calendarEventIdentifier === identifier)
      ) {
        unsubscribe();
        resolve();
      }
    });
  });
}
