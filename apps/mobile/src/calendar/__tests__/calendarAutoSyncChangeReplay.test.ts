import { AppState, type AppStateStatus } from 'react-native';
import { CalendarAutoSyncController } from '../calendarAutoSync';
import {
  bridge,
  event,
  fullAccess,
} from '../testSupport/calendarAutoSyncFixtures';
import type { UpcomingCalendarEvents } from '../types';

test.each([
  'legacy midnight',
  'edit and revoke while away',
  'cold launch denied',
])('%s', async mode => {
  const original = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2034, 5, 1, 23, 55));
  let notify!: (v: AppStateStatus) => void;
  const listener = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_k, cb) => {
      notify = cb;
      return { remove: () => {} };
    });
  const phase = (value: AppStateStatus) => {
    AppState.currentState = value;
    notify(value);
  };
  let result: UpcomingCalendarEvents =
    mode === 'cold launch denied'
      ? { access: 'denied', events: [] }
      : fullAccess(event('first'));
  const read = jest.fn(async () => result);
  const f = bridge({ listUpcomingEvents: read });
  const controller = new CalendarAutoSyncController(f.value);
  try {
    await controller.start();
    if (mode === 'cold launch denied') {
      expect(controller.getSnapshot()).toMatchObject({
        access: 'denied',
        events: [],
      });
      expect(
        controller.getSnapshot().timelineAuthority?.getSnapshot(),
      ).toBeNull();
      return;
    }
    phase('background');
    if (mode === 'legacy midnight') {
      jest.setSystemTime(new Date(2034, 5, 2, 0, 5));
      result = fullAccess(event('next'));
      phase('active');
      await jest.advanceTimersByTimeAsync(0);
      expect({
        reads: read.mock.calls.length,
        id: controller.getSnapshot().events[0]?.calendarEventIdentifier,
      }).toEqual({ reads: 2, id: 'next' });
      return;
    }
    result = fullAccess(event('edited'));
    f.emitEventStoreChange();
    await jest.advanceTimersByTimeAsync(0);
    phase('active');
    await jest.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().events).toEqual([event('edited')]);
    expect(controller.getSnapshot().timelineAuthority?.canRead()).toBe(true);
    phase('background');
    result = { access: 'denied', events: [] };
    f.emitEventStoreChange();
    await jest.advanceTimersByTimeAsync(0);
    phase('active');
    await jest.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot()).toMatchObject({
      access: 'denied',
      events: [],
      query: null,
      loading: false,
    });
    expect(
      controller.getSnapshot().timelineAuthority?.getSnapshot(),
    ).toBeNull();
  } finally {
    controller.stop();
    listener.mockRestore();
    AppState.currentState = original;
    jest.useRealTimers();
  }
});
