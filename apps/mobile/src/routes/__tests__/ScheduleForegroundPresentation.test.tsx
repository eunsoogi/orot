import { useSyncExternalStore } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Dimensions, type AppStateStatus } from 'react-native';
import { CalendarAutoSyncController } from '../../calendar/calendarAutoSync';
import {
  bridge,
  event,
  repository,
} from '../../calendar/testSupport/calendarLinkingTestFixtures';
import {
  scheduleWeekHeight,
  scheduleWeekIndex,
  scheduleWeekOffset,
} from '../../calendar/scheduleWeekLayout';
import type { UpcomingCalendarEvents } from '../../calendar/types';
import { ScheduleRoute } from '../ScheduleRoute';

test('unchanged EventKit return keeps the selected month and reads again on a source change', async () => {
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const appStateListeners = new Set<(value: AppStateStatus) => void>();
  const appState = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) } as never;
    });
  jest.useFakeTimers().setSystemTime(new Date(2035, 4, 15, 12));
  let resolve!: (value: UpcomingCalendarEvents) => void;
  const pending = new Promise<UpcomingCalendarEvents>(done => {
    resolve = done;
  });
  const baseEvent = event('Original calendar event', '2035-06-02T09:00:00Z');
  const earlier = event('First calendar month', '2035-05-17T09:00:00Z');
  const updated = event('Updated calendar event', baseEvent.effectiveAt);
  const repo = repository(async () => []);
  const changeListeners = new Set<() => void>();
  const sourceState = { access: 'fullAccess' as const, generation: 'initial' };
  const readEventSourceState = jest.fn(async () => sourceState);
  const native = bridge({
    addEventStoreListener: listener => {
      changeListeners.add(listener);
      return {
        remove: () => {
          changeListeners.delete(listener);
        },
      };
    },
    readEventSourceState,
    listUpcomingEvents: jest
      .fn()
      .mockResolvedValueOnce({
        access: 'fullAccess',
        events: [earlier, baseEvent],
        sourceState,
      })
      .mockReturnValueOnce(pending),
  });
  const sync = new CalendarAutoSyncController(native);
  function Fixture() {
    const calendarSync = useSyncExternalStore(sync.subscribe, sync.getSnapshot);
    return (
      <ScheduleRoute
        appointmentRepository={repo}
        appointmentState="ready"
        bridge={native}
        calendarSync={calendarSync}
        onRetry={jest.fn()}
        onOpenAppointments={jest.fn()}
        onOpenMedicalAppointments={jest.fn()}
        onAppointmentsChanged={jest.fn()}
      />
    );
  }
  try {
    await sync.start();
    await render(<Fixture />);
    const calendar = screen.getByTestId('calendar-screen');
    const { fontScale, width, height } = Dimensions.get('window');
    await fireEvent(calendar, 'scrollBeginDrag');
    await fireEvent.scroll(calendar, {
      nativeEvent: {
        contentOffset: {
          x: 0,
          y: scheduleWeekOffset(
            scheduleWeekIndex('2035-06-02'),
            scheduleWeekHeight(0, fontScale),
            Math.ceil(44 * Math.max(1, fontScale)),
          ),
        },
        contentSize: { width, height: 50000000 },
        layoutMeasurement: { width, height },
      },
    });
    await fireEvent.press(screen.getByTestId('calendar-day-2035-06-02'));
    expect(screen.getByText('Original calendar event')).toBeTruthy();
    const title = screen.getByTestId('calendar-month-title');
    const date = screen.getByTestId('calendar-day-2035-06-02');
    expect(title).toHaveTextContent('2035년 6월');
    expect(date).toBeSelected();

    await act(async () => {
      for (const phase of ['background', 'active'] as const) {
        AppState.currentState = phase;
        for (const listener of appStateListeners) listener(phase);
      }
    });
    // An unchanged return reads neither the source status nor the events.
    expect(readEventSourceState).not.toHaveBeenCalled();
    expect(native.listUpcomingEvents).toHaveBeenCalledTimes(1);
    expect(repo.list).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('calendar-month-title')).toBe(title);
    expect(screen.getByTestId('calendar-screen')).toBe(calendar);
    expect(screen.getByTestId('calendar-day-2035-06-02')).toBeSelected();
    expect(screen.getByText('Original calendar event')).toBeTruthy();
    expect(screen.queryByTestId('calendar-storage-loading')).toBeNull();

    await act(async () => {
      for (const listener of changeListeners) listener();
    });
    expect(native.listUpcomingEvents).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Original calendar event')).toBeTruthy();
    await act(async () => resolve({ access: 'fullAccess', events: [updated] }));
    expect(screen.getByTestId('calendar-month-title')).toBe(title);
    expect(screen.getByTestId('calendar-screen')).toBe(calendar);
    expect(screen.getByTestId('calendar-day-2035-06-02')).toBeSelected();
    expect(screen.getByText('Updated calendar event')).toBeTruthy();
    expect(screen.queryByText('Original calendar event')).toBeNull();
  } finally {
    await act(() => sync.stop());
    appState.mockRestore();
    AppState.currentState = originalPhase;
    jest.useRealTimers();
  }
});
