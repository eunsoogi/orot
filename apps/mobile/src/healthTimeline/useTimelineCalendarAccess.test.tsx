import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { bridge } from '../calendar/calendarTestUtils';
import type { UpcomingCalendarEvents } from '../calendar/types';
import { useTimelineCalendarAccess } from './useTimelineCalendarAccess';

test('returning from Settings retires the Calendar grant before pending, failed, and denied rechecks', async () => {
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
  let fail!: (reason: Error) => void;
  let denied!: (result: UpcomingCalendarEvents) => void;
  const calendar = bridge({
    listUpcomingEvents: jest
      .fn<Promise<UpcomingCalendarEvents>, []>()
      .mockResolvedValueOnce({ access: 'fullAccess', events: [] })
      .mockResolvedValueOnce({ access: 'fullAccess', events: [] })
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            denied = resolve;
          }),
      ),
  });
  const view = await renderHook(() =>
    useTimelineCalendarAccess(true, calendar),
  );
  try {
    await waitFor(() => expect(view.result.current.status).toBe('allowed'));
    const originalGrant = view.result.current.grant!;
    const oldRead = originalGrant.capture();
    await act(() => setPhase('background'));
    await act(() => setPhase('active'));
    expect(view.result.current.grant).toBe(originalGrant);
    expect(originalGrant.current()).toBe(true);
    expect(oldRead()).toBe(false);
    await act(() => setPhase('background'));
    expect(originalGrant.current()).toBe(false);
    await act(() => setPhase('active'));
    expect(view.result.current.grant).toBe(originalGrant);
    expect(view.result.current.ready).toBe(false);
    await act(() => fail(new Error('synthetic recheck failure')));
    expect(view.result.current.grant).toBe(originalGrant);
    expect(originalGrant.current()).toBe(false);
    await act(() => setPhase('active'));
    expect(view.result.current.grant).toBe(originalGrant);
    expect(view.result.current.ready).toBe(false);
    await act(() => denied({ access: 'denied', events: [] }));
    expect(view.result.current.status).toBe('restricted');
  } finally {
    await view.unmount();
    AppState.currentState = original;
    events.mockRestore();
  }
});
