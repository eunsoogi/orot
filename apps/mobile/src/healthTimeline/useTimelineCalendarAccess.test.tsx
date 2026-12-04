import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { bridge } from '../calendar/calendarTestUtils';
import type { UpcomingCalendarEvents } from '../calendar/types';
import { useTimelineCalendarAccess } from './useTimelineCalendarAccess';

test('app and tab returns keep the Calendar grant with no lookup; a real EventKit change still re-probes', async () => {
  const original = AppState.currentState;
  let listener: (value: AppStateStatus) => void = () => {};
  const events = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_name, receive) => {
      listener = receive;
      return { remove: jest.fn() };
    });
  const setPhase = (state: AppStateStatus) => {
    AppState.currentState = state;
    listener(state);
  };
  AppState.currentState = 'active';
  let changed: () => void = () => {};
  let denied!: (result: UpcomingCalendarEvents) => void;
  const upcoming = jest
    .fn<Promise<UpcomingCalendarEvents>, []>()
    .mockResolvedValueOnce({ access: 'fullAccess', events: [] })
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          denied = resolve;
        }),
    );
  const calendar = bridge({
    listUpcomingEvents: upcoming,
    addEventStoreListener: jest.fn(notify => {
      changed = notify;
      return { remove: jest.fn() };
    }),
  });
  const view = await renderHook(
    ({ active }: { active: boolean }) =>
      useTimelineCalendarAccess(active, calendar),
    { initialProps: { active: true } },
  );
  try {
    await waitFor(() => expect(view.result.current.status).toBe('allowed'));
    const originalGrant = view.result.current.grant!;
    const oldRead = originalGrant.capture();
    for (let round = 0; round < 2; round++) {
      await act(() => setPhase('background'));
      await act(() => setPhase('active'));
    }
    await view.rerender({ active: false });
    await view.rerender({ active: true });
    expect(view.result.current.grant).toBe(originalGrant);
    expect(view.result.current.ready).toBe(true);
    expect(originalGrant.current()).toBe(true);
    expect(oldRead()).toBe(true);
    // Neither app nor tab return asks EventKit again.
    expect(upcoming).toHaveBeenCalledTimes(1);
    // A real EventKit change re-probes and a denial retires the grant.
    await act(() => changed());
    expect(upcoming).toHaveBeenCalledTimes(2);
    await act(() => denied({ access: 'denied', events: [] }));
    expect(view.result.current.status).toBe('restricted');
    expect(originalGrant.current()).toBe(false);
  } finally {
    await view.unmount();
    AppState.currentState = original;
    events.mockRestore();
  }
});

test('a lookup that could not start while away runs once on return', async () => {
  const original = AppState.currentState;
  AppState.currentState = 'background';
  const listeners: ((value: AppStateStatus) => void)[] = [];
  const events = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_name, receive) => {
      listeners.push(receive);
      return { remove: jest.fn() };
    });
  const upcoming = jest.fn(async () => ({
    access: 'fullAccess' as const,
    events: [],
  }));
  const calendar = bridge({ listUpcomingEvents: upcoming });
  const view = await renderHook(() =>
    useTimelineCalendarAccess(true, calendar),
  );
  try {
    expect(upcoming).not.toHaveBeenCalled();
    await act(() => {
      AppState.currentState = 'active';
      listeners.forEach(listen => listen('active'));
    });
    await waitFor(() => expect(view.result.current.status).toBe('allowed'));
    await act(() => {
      AppState.currentState = 'active';
      listeners.forEach(listen => listen('active'));
    });
    expect(upcoming).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    AppState.currentState = original;
    events.mockRestore();
  }
});
