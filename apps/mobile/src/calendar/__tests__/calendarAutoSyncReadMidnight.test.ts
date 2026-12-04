import { AppState, type AppStateStatus } from 'react-native';
import { CalendarAutoSyncController } from '../calendarAutoSync';
import {
  bridge,
  event,
  fullAccess,
  deferred,
} from '../testSupport/calendarAutoSyncFixtures';
import type { UpcomingCalendarEvents } from '../types';

test.each([
  'ordinary midnight',
  'read spans midnight',
  'metadata spans midnight',
  'same day',
])('%s without range metadata', async mode => {
  const old = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers();
  const before = new Date(2034, 5, 1, 23, 59, 58);
  const after = new Date(2034, 5, 2, 0, 0, 2);
  jest.setSystemTime(before);
  let move!: (v: AppStateStatus) => void;
  const sub = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_k, cb) => {
      move = cb;
      return { remove: () => {} };
    });
  const gate = deferred<UpcomingCalendarEvents>();
  const list = jest
    .fn()
    .mockImplementationOnce(() => gate.promise)
    .mockResolvedValue(fullAccess(event('today')));
  const controller = new CalendarAutoSyncController(
    bridge({ listUpcomingEvents: list }).value,
  );
  try {
    const pending = controller.start();
    expect(list).toHaveBeenCalledTimes(1);
    if (mode.includes('spans midnight')) jest.setSystemTime(after);
    const previous = fullAccess(event('prior-window'));
    gate.resolve(
      mode === 'metadata spans midnight'
        ? {
            ...previous,
            query: {
              fromInclusive: before.toISOString(),
              toExclusive: new Date(2035, 5, 1).toISOString(),
              resultLimit: null,
              omittedEventCount: 0,
              complete: true,
              horizonYears: 1,
            },
          }
        : previous,
    );
    await pending;
    if (mode !== 'same day') jest.setSystemTime(after);
    AppState.currentState = 'background';
    move('background');
    AppState.currentState = 'active';
    move('active');
    await jest.advanceTimersByTimeAsync(0);
    expect({
      reads: list.mock.calls.length,
      shown: controller
        .getSnapshot()
        .events.map(e => e.calendarEventIdentifier),
    }).toEqual(
      mode === 'same day'
        ? { reads: 1, shown: ['prior-window'] }
        : { reads: 2, shown: ['today'] },
    );
  } finally {
    controller.stop();
    sub.mockRestore();
    AppState.currentState = old;
    jest.useRealTimers();
  }
});
