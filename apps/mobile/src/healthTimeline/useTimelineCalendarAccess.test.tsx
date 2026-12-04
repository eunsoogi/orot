import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { bridge } from '../calendar/calendarTestUtils';
import type { UpcomingCalendarEvents } from '../calendar/types';
import { useTimelineCalendarAccess } from './useTimelineCalendarAccess';

test('an unchanged return keeps the Calendar grant; only a real denial from Settings retires it', async () => {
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
    // An unchanged return keeps the grant usable while it re-probes.
    await act(() => setPhase('background'));
    await act(() => setPhase('active'));
    expect(view.result.current.grant).toBe(originalGrant);
    expect(view.result.current.ready).toBe(true);
    expect(originalGrant.current()).toBe(true);
    expect(oldRead()).toBe(true);
    await act(() => setPhase('background'));
    await act(() => setPhase('active'));
    expect(view.result.current.grant).toBe(originalGrant);
    expect(view.result.current.ready).toBe(true);
    // An inconclusive probe keeps the settled grant.
    await act(() => fail(new Error('synthetic recheck failure')));
    expect(view.result.current.grant).toBe(originalGrant);
    expect(originalGrant.current()).toBe(true);
    // A real permission revocation in Settings is still handled.
    await act(() => setPhase('active'));
    await act(() => denied({ access: 'denied', events: [] }));
    expect(view.result.current.status).toBe('restricted');
    expect(originalGrant.current()).toBe(false);
  } finally {
    await view.unmount();
    AppState.currentState = original;
    events.mockRestore();
  }
});
