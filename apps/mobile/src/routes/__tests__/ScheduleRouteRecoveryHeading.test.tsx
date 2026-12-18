import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { CalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import type { CalendarBridge } from '../../calendar/types';
import { t } from '../../i18n';
import { expectSharedPageHeading } from '../../layout/testSupport/pageHeadingTestSupport';
import { ScheduleRoute } from '../ScheduleRoute';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { ordinary } from '../../navigation/testSupport/physicalRailHarness';

/** Schedule's loading and recovery states replace the calendar as the whole
 * page, so they keep the Settings page title at the shared gutter. */
test.each(['loading', 'failed'] as const)(
  'keeps the Settings page title while appointments are %s',
  async appointmentState => {
    await render(
      <ScheduleRoute
        appointmentRepository={null}
        appointmentState={appointmentState}
        bridge={{} as CalendarBridge}
        calendarSync={{} as CalendarAutoSyncState}
        onRetry={jest.fn()}
        onOpenAppointments={jest.fn()}
        onOpenMedicalAppointments={jest.fn()}
        onAppointmentsChanged={jest.fn()}
      />,
    );
    const title = screen.getByTestId('schedule-fallback-title');
    expectSharedPageHeading(title, t('schedule.title'));
    expect(StyleSheet.flatten(title.parent!.props.style)).toMatchObject({
      paddingHorizontal: 20,
      paddingTop: 24,
    });
  },
);

type Measure = (
  ancestor: HostInstance,
  receive: (x: number, y: number, width: number, height: number) => void,
) => void;

test('Schedule recovery adds Retry to its existing title without moving the opening or failed body', async () => {
  const native = View as unknown as { prototype: { measureLayout: Measure } };
  const measure = jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, receive) => receive(20, 24, 350, 42));
  const controller = createNavigationController('schedule');
  const retry = jest.fn();
  const route = (state: 'loading' | 'failed') => (
    <SafeAreaInsetsContext.Provider value={ordinary.safeAreaInsets}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        contentLayoutOwner="screen"
        surface={NavigationGlassFallbackSurface}
      >
        {() => (
          <ScheduleRoute
            appointmentRepository={null}
            appointmentState={state}
            bridge={{} as CalendarBridge}
            calendarSync={{} as CalendarAutoSyncState}
            onRetry={retry}
            onOpenAppointments={jest.fn()}
            onOpenMedicalAppointments={jest.fn()}
            onAppointmentsChanged={jest.fn()}
          />
        )}
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>
  );
  const view = await render(route('loading'));
  const region = () =>
    StyleSheet.flatten(
      screen.getByTestId('navigation-content-region').props.style,
    );
  try {
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      { nativeEvent: { ...ordinary, navigationSide: 'bottom' } },
    );
    await fireEvent(
      screen.getByTestId('navigation-visible-viewport'),
      'layout',
      {
        nativeEvent: { layout: ordinary.windowBounds },
      },
    );
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-band'),
      'layout',
      {
        nativeEvent: { layout: { x: 0, y: 0, width: 350, height: 42 } },
      },
    );
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-title'),
      'layout',
      {
        nativeEvent: { layout: { x: 0, y: 0, width: 122, height: 42 } },
      },
    );
    const initial = region();
    expect(initial).toMatchObject({ top: ordinary.safeAreaInsets.top });
    expect(screen.getByText(t('appointments.opening'))).toBeVisible();
    expect(screen.queryByTestId('schedule-retry')).toBeNull();
    await view.rerender(route('failed'));
    expect(region()).toEqual(initial);
    expect(screen.getAllByTestId('schedule-fallback-title')).toHaveLength(1);
    expect(screen.getByText(t('appointments.openError'))).toBeVisible();
    const retryButton = within(
      screen.getByTestId('navigation-hosted-route-actions'),
    ).getByTestId('schedule-retry');
    expect(retryButton).toHaveStyle({ width: 44, height: 44 });
    expect(screen.getAllByTestId('schedule-retry')).toHaveLength(1);
    await fireEvent.press(retryButton);
    expect(retry).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    measure.mockRestore();
  }
});
