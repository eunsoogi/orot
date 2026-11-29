import { act, fireEvent, render } from '@testing-library/react-native';
import { AppState, Platform, UIManager } from 'react-native';
import { AppRouteContent } from '../AppRouteContent';
import { recentRouteProps } from '../testSupport/recentRecordsRouteTestSupport';
import { RecordSourceNavigationProvider } from '../RecordSourceNavigation';
import { eventKitCalendarBridge } from '../../calendar/calendarBridge';
import { CalendarAutoSyncController } from '../../calendar/calendarAutoSync';
import { repository } from '../../calendar/calendarLinkingTestFixtures';
import { proveOwnedScheduleTransition } from '../testSupport/proveOwnedScheduleTransition';
import type { AppRouteContentProps } from '../AppProps';
import type { createScheduleTimelineReactHost } from '../../calendar/createScheduleTimelineReactHost';
import type { ComponentProps } from 'react';

const mockNavigation = {
  isFocused: jest.fn(() => true),
  addListener: jest.fn(() => () => undefined),
};
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  useIsFocused: () => mockNavigation.isFocused(),
}));
jest.mock('../../calendar/calendarBridge', () => {
  const { createCalendarBridge } = jest.requireActual(
    '../../calendar/calendarBridge',
  );
  return {
    ...jest.requireActual('../../calendar/calendarBridge'),
    eventKitCalendarBridge: createCalendarBridge({
      listUpcomingEvents: async () => ({ access: 'fullAccess', events: [] }),
      requestAccessAndListUpcomingEvents: async () => ({
        access: 'fullAccess',
        events: [],
      }),
      requestEventAccess: async () => 'fullAccess',
      findEvent: async () => ({ access: 'fullAccess', event: null }),
      listEventsInRange: async () => ({ access: 'fullAccess', events: [] }),
      listScheduleEventsInRange: jest.fn(
        async (start: string, end: string) => ({
          access: 'fullAccess',
          events: [],
          sourceReceipt: '00000000-0000-4000-8000-000000000001',
          query: {
            fromInclusive: start,
            toExclusive: end,
            complete: true,
            omittedEventCount: 0,
            resultLimit: null,
          },
        }),
      ),
      areScheduleTimelineSourceReceiptsCurrent: jest.fn(async () => true),
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    }),
  };
});
type NativeHost = Parameters<typeof createScheduleTimelineReactHost>[0];
let mockHost: ComponentProps<NativeHost>;
jest.mock('../../calendar/OrotScheduleTimelineNativeComponent', () => {
  const { View: NativeView } = jest.requireActual('react-native');
  const React = jest.requireActual('react');
  return {
    __esModule: true,
    default: (props: ComponentProps<NativeHost>) => {
      mockHost = props;
      return React.createElement(NativeView, {
        testID: 'synthetic-native-schedule',
      });
    },
  };
});

const original = {
  platform: Platform.OS,
  phase: AppState.currentState,
  registry: Object.getOwnPropertyDescriptor(UIManager, 'hasViewManagerConfig'),
};
const available = jest.fn(() => true);
beforeEach(() => {
  Platform.OS = 'ios';
  AppState.currentState = 'active';
  Object.defineProperty(UIManager, 'hasViewManagerConfig', {
    configurable: true,
    value: available,
  });
  available.mockReturnValue(true);
  jest.spyOn(eventKitCalendarBridge, 'listScheduleEventsInRange');
  mockNavigation.isFocused.mockReturnValue(true);
});
afterEach(() => {
  Platform.OS = original.platform;
  AppState.currentState = original.phase;
  if (original.registry)
    Object.defineProperty(UIManager, 'hasViewManagerConfig', original.registry);
  else Reflect.deleteProperty(UIManager, 'hasViewManagerConfig');
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

function fixture() {
  const routeOwner = { current: true, notifications: new Set<() => void>() };
  const controller = new CalendarAutoSyncController(eventKitCalendarBridge);
  const props = {
    ...recentRouteProps(),
    appointmentRepository: repository(async () => []),
    calendarBridge: eventKitCalendarBridge,
    calendarSync: {
      ...controller.getSnapshot(),
      access: 'fullAccess' as const,
      requestAccess: controller.requestAccess,
      refresh: controller.refresh,
    },
    actions: {
      route: { name: 'schedule', key: 'synthetic-schedule' },
      ownership: {
        isCurrent: () => routeOwner.current,
        subscribe(notify: () => void) {
          routeOwner.notifications.add(notify);
          return () => {
            routeOwner.notifications.delete(notify);
          };
        },
      },
      onBack: async () => true,
      onHome: async () => true,
      push: () => null,
      replace: () => null,
      registerLeaveState: () => () => undefined,
    },
  } satisfies AppRouteContentProps;
  const frame = (next: AppRouteContentProps = props) => (
    <RecordSourceNavigationProvider>
      <AppRouteContent {...next} />
    </RecordSourceNavigationProvider>
  );
  return {
    props,
    controller,
    frame,
    setCurrent(value: boolean) {
      routeOwner.current = value;
      for (const notify of routeOwner.notifications) notify();
    },
  };
}

it('adopts only the authenticated stock Calendar bridge under the mounted current Schedule route', async () => {
  const f = fixture();
  f.setCurrent(false);
  const view = await render(f.frame());
  expect(available).toHaveBeenCalledWith('OrotScheduleTimeline');
  expect(view.getByTestId('synthetic-native-schedule')).toBeVisible();
  await fireEvent(view.getByTestId('schedule-pinned-header'), 'layout', {
    nativeEvent: { layout: { width: 390, height: 140, x: 0, y: 0 } },
  });
  expect(mockHost.active).toBe(false);
  await act(() => f.setCurrent(true));
  expect(mockHost.active).toBe(true);
  expect(mockHost.presentation).toBe('');
  expect(
    eventKitCalendarBridge.listScheduleEventsInRange,
  ).not.toHaveBeenCalled();
  const current = mockHost;
  await act(() => f.setCurrent(false));
  expect(mockHost.active).toBe(false);
  expect(mockHost.presentation).toBe('');
  expect(current.sessionRevision).toBeGreaterThan(0);
});

it.each([
  'unregistered',
  'other bridge',
  'missing owner',
  'partial ABI',
  'unproven authority',
  'denied',
  'unsupported',
] as const)(
  'keeps legacy Schedule when %s and never switches a used fallback in place',
  async reason => {
    const f = fixture();
    let next: AppRouteContentProps = f.props;
    const previousProbe =
      eventKitCalendarBridge.areScheduleTimelineSourceReceiptsCurrent;
    if (reason === 'partial ABI')
      Object.defineProperty(
        eventKitCalendarBridge,
        'areScheduleTimelineSourceReceiptsCurrent',
        { value: undefined },
      );
    if (reason === 'missing owner')
      next = { ...next, actions: { ...next.actions, ownership: undefined } };
    if (reason === 'unregistered') available.mockReturnValue(false);
    if (reason === 'other bridge')
      next = { ...next, calendarBridge: { ...next.calendarBridge } };
    if (reason === 'unproven authority')
      next = {
        ...next,
        calendarSync: { ...next.calendarSync, timelineAuthority: undefined },
      };
    if (reason === 'denied')
      next = {
        ...next,
        calendarSync: { ...next.calendarSync, access: 'denied' },
      };
    if (reason === 'unsupported') Platform.OS = 'android';
    const view = await render(f.frame(next)).finally(() => {
      if (reason === 'partial ABI')
        Object.defineProperty(
          eventKitCalendarBridge,
          'areScheduleTimelineSourceReceiptsCurrent',
          { value: previousProbe },
        );
    });
    expect(view.getByTestId('calendar-screen')).toBeVisible();
    expect(view.queryByTestId('synthetic-native-schedule')).toBeNull();
    Platform.OS = 'ios';
    available.mockReturnValue(true);
    await view.rerender(f.frame());
    expect(view.getByTestId('calendar-screen')).toBeVisible();
    expect(view.queryByTestId('synthetic-native-schedule')).toBeNull();
    expect(
      eventKitCalendarBridge.listScheduleEventsInRange,
    ).not.toHaveBeenCalled();
  },
);

it('returns to the existing Schedule without remounting native after definitive Calendar access loss', async () => {
  const f = fixture();
  const view = await render(f.frame());
  expect(view.getByTestId('synthetic-native-schedule')).toBeVisible();
  await view.rerender(
    f.frame({
      ...f.props,
      calendarSync: { ...f.props.calendarSync, access: 'denied' },
    }),
  );
  expect(view.getByTestId('calendar-screen')).toBeVisible();
  expect(view.queryByTestId('synthetic-native-schedule')).toBeNull();
  await view.rerender(f.frame());
  expect(view.queryByTestId('synthetic-native-schedule')).toBeNull();
});

it('admits real native ranges after transition and rejects an old probe after re-entry', () =>
  proveOwnedScheduleTransition(fixture(), () => mockHost));
