import { AppState } from 'react-native';
import type { AppStateStatus } from 'react-native';
import { CalendarAutoSyncController } from '../calendarAutoSync';
import type { UpcomingCalendarEvents } from '../types';
import {
  bridge,
  deferred,
  event,
  fullAccess,
  waitForEvents,
} from '../testSupport/calendarAutoSyncFixtures';

describe('CalendarAutoSyncController', () => {
  it('loads authorized events at startup without requesting access or classifying them', async () => {
    const calendar = bridge({
      listUpcomingEvents: jest.fn(async () =>
        fullAccess(event('initial-event')),
      ),
    });
    const controller = new CalendarAutoSyncController(calendar.value);

    await controller.start();

    expect(controller.getSnapshot().events).toEqual([event('initial-event')]);
    expect(calendar.value.listUpcomingEvents).toHaveBeenCalledTimes(1);
    expect(calendar.value.requestEventAccess).not.toHaveBeenCalled();
    expect(
      calendar.value.requestAccessAndListUpcomingEvents,
    ).not.toHaveBeenCalled();
    controller.stop();
  });

  it('keeps the settled view on an unchanged foreground return and refreshes on EventKit changes', async () => {
    let onAppStateChange: ((state: AppStateStatus) => void) | undefined;
    const addAppStateListener = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        onAppStateChange = listener;
        return { remove: jest.fn() } as never;
      });
    const calendar = bridge({
      listUpcomingEvents: jest
        .fn()
        .mockResolvedValueOnce(fullAccess(event('startup')))
        .mockResolvedValueOnce(fullAccess(event('event-change'))),
    });
    const controller = new CalendarAutoSyncController(calendar.value);

    try {
      await controller.start();
      expect(controller.getSnapshot().events).toEqual([event('startup')]);
      expect(onAppStateChange).toEqual(expect.any(Function));

      onAppStateChange?.('background');
      onAppStateChange?.('active');
      await Promise.resolve();
      // An unchanged same-day return reads nothing.
      expect(controller.getSnapshot().events).toEqual([event('startup')]);
      expect(calendar.value.listUpcomingEvents).toHaveBeenCalledTimes(1);

      const updated = waitForEvents(controller, 'event-change');
      calendar.emitEventStoreChange();
      await updated;
      expect(calendar.value.listUpcomingEvents).toHaveBeenCalledTimes(2);
    } finally {
      controller.stop();
      addAppStateListener.mockRestore();
    }
  });

  it('serializes overlapping refreshes and publishes only the latest EventKit snapshot', async () => {
    const first = deferred<UpcomingCalendarEvents>();
    const second = deferred<UpcomingCalendarEvents>();
    const started = deferred<void>();
    const listUpcomingEvents = jest
      .fn()
      .mockImplementationOnce(() => {
        started.resolve();
        return first.promise;
      })
      .mockReturnValueOnce(second.promise);
    const calendar = bridge({ listUpcomingEvents });
    const controller = new CalendarAutoSyncController(calendar.value);

    const firstRefresh = controller.start();
    await started.promise;
    calendar.emitEventStoreChange();
    expect(listUpcomingEvents).toHaveBeenCalledTimes(1);

    first.resolve(fullAccess(event('older-snapshot')));
    // The first response is stale; a second read is required before this refresh settles.
    await Promise.resolve();
    await Promise.resolve();
    expect(listUpcomingEvents).toHaveBeenCalledTimes(2);
    expect(
      controller
        .getSnapshot()
        .events.some(item => item.calendarEventIdentifier === 'older-snapshot'),
    ).toBe(false);

    second.resolve(fullAccess(event('latest-snapshot')));
    await firstRefresh;
    expect(controller.getSnapshot().events).toEqual([event('latest-snapshot')]);
    expect(listUpcomingEvents).toHaveBeenCalledTimes(2);
    controller.stop();
  });

  it('clears revoked calendar details and reloads after Settings grants access', async () => {
    const listUpcomingEvents = jest
      .fn()
      .mockResolvedValueOnce(fullAccess(event('before-revocation')))
      .mockResolvedValueOnce({ access: 'denied', events: [] })
      .mockResolvedValueOnce(fullAccess(event('authorized-event')));
    const requestEventAccess = jest
      .fn()
      .mockResolvedValueOnce('denied' as const)
      .mockResolvedValueOnce('fullAccess' as const);
    const calendar = bridge({ listUpcomingEvents, requestEventAccess });
    const controller = new CalendarAutoSyncController(calendar.value);
    await controller.start();

    await controller.requestAccess();
    expect(controller.getSnapshot().access).toBe('denied');
    expect(controller.getSnapshot().events).toEqual([]);

    await controller.requestAccess();
    expect(controller.getSnapshot().events).toEqual([
      event('authorized-event'),
    ]);
    expect(requestEventAccess).toHaveBeenCalledTimes(2);
    expect(listUpcomingEvents).toHaveBeenCalledTimes(3);
    controller.stop();
  });
});
