import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { ScheduleTimelineHostProps } from '../ScheduleTimelineBridge';
import {
  fixture,
  syntheticOwner,
} from '../testSupport/scheduleTimelineWindowTestFixture';
import { phases } from '../testSupport/schedulePhases';
import { ScheduleRoute } from '../../routes/ScheduleRoute';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';

const windowBounds = { x: 0, y: 0, width: 390, height: 768 };
const insets = { top: 59, left: 0, right: 0, bottom: 34 };
const title = { x: 0, y: 0, width: 122, height: 42 };
const trueTitleBand = { x: 20, y: 24, width: 350, height: 42 };
const pinnedHeight = 120;
type Measure = (
  host: HostInstance,
  receive: (x: number, y: number, width: number, height: number) => void,
) => void;
const region = () =>
  StyleSheet.flatten(
    screen.getByTestId('navigation-content-region').props.style,
  );

async function registerGeometry() {
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: {
        hasHinge: false,
        windowBounds,
        safeAreaInsets: insets,
        reservedRegionsSupported: true,
        reservedRegions: [],
        navigationSide: 'bottom',
      },
    },
  );
  await fireEvent(screen.getByTestId('navigation-visible-viewport'), 'layout', {
    nativeEvent: { layout: windowBounds },
  });
  await fireEvent(screen.getByTestId('schedule-pinned-header'), 'layout', {
    nativeEvent: {
      layout: { x: 0, y: 0, width: trueTitleBand.width, height: pinnedHeight },
    },
  });
}

async function registerTitle() {
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-band'),
    'layout',
    {
      nativeEvent: { layout: { ...trueTitleBand, x: 0, y: 0 } },
    },
  );
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-title'),
    'layout',
    {
      nativeEvent: { layout: title },
    },
  );
}

test.each([
  ['React calendar', 'appointments', 'schedule-open-appointments', true],
  ['UIKit timeline host', 'medical', 'open-medical-appointments', true],
  ['React calendar', 'medical', 'open-medical-appointments', false],
] as const)(
  '%s preserves pinned date geometry and %s routing (%s, top gutter=%s)',
  async (kind, destination, action, room) => {
    const phase = phases();
    const f = fixture();
    await act(f.owner.start);
    const native = View as unknown as { prototype: { measureLayout: Measure } };
    const measure = jest
      .spyOn(native.prototype, 'measureLayout')
      .mockImplementation((_host, receive) =>
        receive(
          trueTitleBand.x,
          room ? trueTitleBand.y : 0,
          trueTitleBand.width,
          trueTitleBand.height,
        ),
      );
    const controller = createNavigationController<
      'schedule' | 'appointments' | 'medical'
    >('schedule');
    let hostProps: ScheduleTimelineHostProps | undefined;
    function Host(props: ScheduleTimelineHostProps) {
      hostProps = props;
      return <View testID="schedule-controlled-uikit-host" />;
    }
    const routeKey = controller.getSnapshot().currentRoute.key;
    const candidate =
      kind === 'UIKit timeline host'
        ? {
            Host,
            routeScope: {
              current: () => {
                const state = controller.getSnapshot();
                return (
                  !state.isTransitioning && state.currentRoute.key === routeKey
                );
              },
              subscribe: controller.subscribe,
            },
          }
        : undefined;
    const view = await render(
      <SafeAreaInsetsContext.Provider value={insets}>
        <NavigationRouteAdapter
          controller={controller}
          compactChrome
          contentLayoutOwner="screen"
          surface={NavigationGlassFallbackSurface}
        >
          {actions =>
            actions.route.name === 'schedule' ? (
              <ScheduleRoute
                bridge={f.range}
                appointmentRepository={f.repo}
                appointmentState="ready"
                calendarSync={f.owner.getSnapshot()}
                nativeTimelineCandidate={candidate}
                onRetry={jest.fn()}
                onOpenAppointments={() => actions.push('appointments')}
                onOpenMedicalAppointments={() => actions.push('medical')}
                onAppointmentsChanged={jest.fn()}
              />
            ) : (
              <View testID={actions.route.name + '-destination'} />
            )
          }
        </NavigationRouteAdapter>
      </SafeAreaInsetsContext.Provider>,
    );
    try {
      await registerGeometry();
      const pinned = screen.getByTestId('schedule-pinned-header');
      expect(within(pinned).getByTestId('calendar-title')).toBeVisible();
      expect(
        within(pinned).getByTestId('schedule-pinned-weekdays'),
      ).toBeVisible();
      expect(region().top).toBe(59);
      expect(region().overflow).toBeUndefined();
      const timeline = () =>
        screen.getByTestId(
          candidate ? 'schedule-controlled-uikit-host' : 'calendar-screen',
        );
      const geometry = () =>
        candidate
          ? [
              hostProps?.headerInset,
              hostProps?.sessionRevision,
              hostProps?.initialWeek,
            ]
          : [
              StyleSheet.flatten(timeline().props.contentContainerStyle)
                .paddingTop,
              timeline().props.contentOffset,
            ];
      const previous = geometry();
      expect(previous[0]).toBe(pinnedHeight);
      if (candidate && hostProps) {
        const { sessionRevision, onSourceReady } = hostProps;
        expect(sessionRevision).toBeGreaterThan(0);
        await act(() =>
          onSourceReady({
            sessionRevision,
            sourceOwner: syntheticOwner('shared pinned header'),
          }),
        );
        await act(() => phase('inactive'));
        expect(hostProps?.sessionRevision).toBe(sessionRevision);
        await act(() => phase('active'));
        expect(hostProps?.sessionRevision).toBe(sessionRevision);
      }
      await registerTitle();
      expect(geometry()).toEqual(previous);
      expect(screen.getAllByTestId('calendar-title')).toHaveLength(1);
      const expectedHost = room
        ? 'navigation-hosted-route-actions'
        : 'navigation-direct-pending-dock';
      if (room) {
        expect(region().top).toBe(59);
        expect(region().overflow).toBeUndefined();
      } else {
        expect(region().top).toBe(59);
        expect(region().overflow).toBeUndefined();
        expect(
          screen.queryByTestId('navigation-hosted-route-actions'),
        ).toBeNull();
      }
      expect(
        within(pinned).getByTestId('schedule-pinned-weekdays'),
      ).toBeVisible();
      expect(timeline()).toBeVisible();
      expect(screen.getAllByTestId('schedule-open-appointments')).toHaveLength(
        1,
      );
      expect(screen.getAllByTestId('open-medical-appointments')).toHaveLength(
        1,
      );
      const control = within(screen.getByTestId(expectedHost)).getByTestId(
        action,
      );
      expect(control).toHaveStyle({ width: 44, height: 44 });
      await fireEvent.press(control);
      expect(controller.getSnapshot().currentRoute.name).toBe(destination);
      expect(screen.getByTestId(destination + '-destination')).toBeVisible();
      expect(screen.queryByTestId(action)).toBeNull();
    } finally {
      await view.unmount();
      f.owner.stop();
      measure.mockRestore();
    }
  },
);
