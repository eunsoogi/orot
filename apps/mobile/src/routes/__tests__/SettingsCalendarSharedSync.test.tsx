import '../testSupport/activeSettingsSyncProtection';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { SettingsHealthSyncRequest } from '../../healthkit/autoSyncLocal';
import { useCalendarAutoSync } from '../../calendar/useCalendarAutoSync';
import type {
  CalendarAccessState,
  CalendarBridge,
  UpcomingCalendarEvents,
} from '../../calendar/types';
import {
  bridge,
  deferred,
  fullAccess,
} from '../../calendar/testSupport/calendarAutoSyncFixtures';
import { installReportAppState } from '../testSupport/generatedReportPublicSourceFixture';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

const status = () =>
  screen.getByTestId('settings-calendar-sync-section-status');
const sync = () => screen.getByTestId('settings-sync-retry');
const loadSelection = async () => ['sleep'] as const;
const loadStatus = async () => null;
const waiting = { access: 'notDetermined' as const, events: [] };
const originalPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
  jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
});
afterEach(() => {
  jest.restoreAllMocks();
  AppState.currentState = originalPhase;
});

function Harness({
  calendar,
  requestSync,
  ownership,
}: {
  readonly calendar: CalendarBridge;
  readonly ownership?: NavigationRouteOwnership;
  readonly requestSync: (request: SettingsHealthSyncRequest) => Promise<{
    readonly status: 'complete';
    readonly attemptedFeatures: readonly ['sleep'];
  }>;
}) {
  const calendarSync = useCalendarAutoSync(calendar);
  return (
    <SettingsSyncStatusRoute
      embedded
      ownership={ownership}
      calendarSync={calendarSync}
      loadSelection={loadSelection}
      loadStatus={loadStatus}
      requestSync={requestSync}
    />
  );
}

function healthSync() {
  return jest.fn(
    async ({ onAuthorizationSettled }: SettingsHealthSyncRequest) => {
      onAuthorizationSettled();
      return {
        status: 'complete' as const,
        attemptedFeatures: ['sleep'] as const,
      };
    },
  );
}

test('one Settings press keeps Calendar queued during the shared startup read and confirms only a completed event list', async () => {
  const startup = deferred<UpcomingCalendarEvents>();
  const events = deferred<UpcomingCalendarEvents>();
  const listUpcomingEvents = jest
    .fn()
    .mockReturnValueOnce(startup.promise)
    .mockReturnValueOnce(events.promise);
  const requestEventAccess = jest.fn(async () => 'fullAccess' as const);
  const calendar = bridge({ listUpcomingEvents, requestEventAccess });
  const requestSync = healthSync();
  await render(<Harness calendar={calendar.value} requestSync={requestSync} />);
  expect(status().props.accessibilityState.busy).toBe(true);
  await fireEvent.press(sync());
  expect(requestSync).toHaveBeenCalledTimes(1);
  expect(requestEventAccess).not.toHaveBeenCalled();
  expect(listUpcomingEvents).toHaveBeenCalledTimes(1);
  await act(() => startup.resolve(waiting));
  expect(requestEventAccess).toHaveBeenCalledTimes(1);
  expect(listUpcomingEvents).toHaveBeenCalledTimes(2);
  expect(status().props.accessibilityState.busy).toBe(true);
  await act(() => events.resolve(fullAccess())); // A successful empty calendar still completed.
  expect(status().props.accessibilityLabel).toMatch(/완료$/);
  expect(requestEventAccess).toHaveBeenCalledTimes(1);
});

test.each(['noDecision', 'nativeError'] as const)(
  'shows retryable after a real %s instead of silently leaving Calendar pending',
  async state => {
    const listUpcomingEvents = jest.fn(async () => waiting);
    const requestEventAccess = jest.fn(async () => {
      if (state === 'nativeError')
        throw new Error('Synthetic native authorization error');
      return 'notDetermined' as const;
    });
    const calendar = bridge({ listUpcomingEvents, requestEventAccess });
    const requestSync = healthSync();
    await render(
      <Harness calendar={calendar.value} requestSync={requestSync} />,
    );
    expect(status().props.accessibilityLabel).toMatch(/대기$/);
    await fireEvent.press(sync());
    expect(status().props.accessibilityLabel).toMatch(/다시 시도 필요$/);
    expect(requestEventAccess).toHaveBeenCalledTimes(1);
    expect(listUpcomingEvents).toHaveBeenCalledTimes(1);
    expect(requestSync).toHaveBeenCalledTimes(1);
  },
);

test.each(['fullAccess', 'denied', 'restricted', 'writeOnly'] as const)(
  'the Settings permission round trip owns one authorized EventKit read: %s',
  async access => {
    const move = installReportAppState();
    const permission = deferred<CalendarAccessState>();
    const events = deferred<UpcomingCalendarEvents>();
    const listUpcomingEvents = jest
      .fn()
      .mockResolvedValueOnce(waiting)
      .mockReturnValue(events.promise);
    const requestEventAccess = jest.fn(() => permission.promise);
    const readEventSourceState = jest.fn(async () => ({
      access,
      generation: 'native-return',
    }));
    const calendar = bridge({
      listUpcomingEvents,
      requestEventAccess,
      readEventSourceState,
    });
    const requestSync = healthSync();
    await render(
      <Harness calendar={calendar.value} requestSync={requestSync} />,
    );
    expect(listUpcomingEvents).toHaveBeenCalledTimes(1);
    await fireEvent.press(sync());
    expect(requestEventAccess).toHaveBeenCalledTimes(1);
    await move('inactive');
    await act(() => calendar.emitEventStoreChange());
    await act(() => permission.resolve(access));
    expect(listUpcomingEvents).toHaveBeenCalledTimes(1);
    await move('active');
    if (access === 'fullAccess') {
      expect(listUpcomingEvents).toHaveBeenCalledTimes(2);
      expect(status().props.accessibilityState.busy).toBe(true);
      await act(() => calendar.emitEventStoreChange());
      await act(() =>
        events.resolve({
          ...fullAccess(),
          sourceState: { access: 'fullAccess', generation: 'native-return' },
        }),
      );
    }
    expect(listUpcomingEvents).toHaveBeenCalledTimes(
      access === 'fullAccess' ? 2 : 1,
    );
    // A denied dismissal only probes access; it never lists occurrences.
    expect(readEventSourceState).toHaveBeenCalledTimes(1);
    expect(requestEventAccess).toHaveBeenCalledTimes(1);
    expect(status().props.accessibilityLabel).toMatch(
      access === 'fullAccess' ? /완료$/ : /다시 시도 필요$/,
    );
    if (access === 'fullAccess') {
      await act(() => calendar.emitEventStoreChange());
      expect(listUpcomingEvents).toHaveBeenCalledTimes(3);
    }
  },
);

test.each([
  'background',
  'retired-route',
  'returned',
  'returned-revoked',
] as const)(
  'a held Settings Calendar read cannot replay or publish after %s',
  async interruption => {
    const move = installReportAppState();
    let current = true;
    let changed = () => {};
    const ownership = {
      isCurrent: () => current,
      subscribe(listener: () => void) {
        changed = listener;
        return () => {};
      },
    };
    const events = deferred<UpcomingCalendarEvents>();
    const listUpcomingEvents = jest
      .fn()
      .mockResolvedValueOnce(waiting)
      .mockReturnValue(events.promise);
    const readEventSourceState = jest.fn(async () => ({
      access:
        interruption === 'returned-revoked'
          ? ('denied' as const)
          : ('fullAccess' as const),
      generation: 'changed-after-read',
    }));
    const calendar = bridge({
      listUpcomingEvents,
      requestEventAccess: async () => 'fullAccess',
      readEventSourceState,
    });
    await render(
      <Harness
        calendar={calendar.value}
        requestSync={healthSync()}
        ownership={ownership}
      />,
    );
    await fireEvent.press(sync());
    expect(listUpcomingEvents).toHaveBeenCalledTimes(2);
    if (interruption === 'retired-route')
      await act(async () => {
        current = false;
        changed();
      });
    else await move('background');
    const returned = interruption.startsWith('returned');
    if (returned) await move('active');
    await act(() =>
      events.resolve({
        ...fullAccess(),
        sourceState: { access: 'fullAccess', generation: 'when-dispatched' },
      }),
    );
    expect(listUpcomingEvents).toHaveBeenCalledTimes(2);
    expect(readEventSourceState).toHaveBeenCalledTimes(returned ? 1 : 0);
    expect(status().props.accessibilityLabel).toMatch(
      returned ? /다시 시도 필요$/ : /대기$/,
    );
    expect(sync().props.accessibilityState.busy).toBe(false);
  },
);
