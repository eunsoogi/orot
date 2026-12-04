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
  const prior = { access: 'fullAccess' as const, generation: 'a' };
  const changed = { ...prior, generation: 'b' };
  const events = fullAccess(event('same'));
  const range = deferred<UpcomingCalendarEvents>();
  const check = deferred<void>();
  const started = deferred<void>();
  const calendar = bridge({
    listUpcomingEvents: jest
      .fn()
      .mockResolvedValueOnce({ ...events, sourceState: prior })
      .mockImplementationOnce(() => {
        started.resolve();
        return range.promise;
      }),
    readEventSourceState: jest
      .fn()
      .mockResolvedValueOnce(changed)
      .mockImplementationOnce(async () => {
        await check.promise;
        throw new Error('EventKit unavailable');
      }),
  });
  const controller = new CalendarAutoSyncController(calendar.value);
  try {
    await controller.start();
    const authority = controller.getSnapshot().timelineAuthority!;
    expect(authority.canRead()).toBe(true);
    move('background');
    move('active');
    await started.promise;
    move('background');
    move('active');
    range.resolve({ ...events, sourceState: changed });
    await Promise.resolve();
    expect(authority.canRead()).toBe(false);
    check.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(authority.canRead()).toBe(false);
    expect(controller.getSnapshot().events).toEqual(events.events);
  } finally {
    controller.stop();
    app.mockRestore();
    AppState.currentState = original;
  }
});
