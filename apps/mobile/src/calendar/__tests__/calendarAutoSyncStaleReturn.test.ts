import { AppState, type AppStateStatus } from 'react-native';
import type { UpcomingCalendarEvents } from '../types';
import { CalendarAutoSyncController } from '../calendarAutoSync';
import {
  bridge,
  deferred,
  event,
  fullAccess,
} from '../testSupport/calendarAutoSyncFixtures';

test('a late range response cannot reopen selection after a second suspension', async () => {
  const original = AppState.currentState;
  AppState.currentState = 'active';
  let receive!: (phase: AppStateStatus) => void;
  const app = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      receive = listener;
      return { remove: jest.fn() };
    });
  const move = (phase: AppStateStatus) => {
    AppState.currentState = phase;
    receive(phase);
  };
  const events = fullAccess(event('same'));
  const range = deferred<UpcomingCalendarEvents>();
  const started = deferred<void>();
  const calendar = bridge({
    listUpcomingEvents: jest
      .fn()
      .mockResolvedValueOnce(events)
      .mockImplementationOnce(() => {
        started.resolve();
        return range.promise;
      })
      .mockResolvedValue(events),
    readEventSourceState: jest.fn(),
  });
  const controller = new CalendarAutoSyncController(calendar.value);
  try {
    await controller.start();
    const authority = controller.getSnapshot().timelineAuthority!;
    expect(authority.canRead()).toBe(true);
    // A real EventKit change starts a read; the app leaves twice before it ends.
    calendar.emitEventStoreChange();
    await started.promise;
    move('background');
    move('active');
    move('background');
    range.resolve(events);
    await Promise.resolve();
    await Promise.resolve();
    expect(authority.canRead()).toBe(false);
    move('active');
    await new Promise<void>(resolve => setImmediate(() => resolve()));
    expect(controller.getSnapshot().events).toEqual(events.events);
    expect(calendar.value.readEventSourceState).not.toHaveBeenCalled();
  } finally {
    controller.stop();
    app.mockRestore();
    AppState.currentState = original;
  }
});
