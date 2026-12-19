import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { SavedReportDetail } from '../../layout/SavedReportDetail';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationRouteScrollView } from '../NavigationRouteScrollView';
import { createNavigationController } from '../navigationController';
import { ordinary } from '../testSupport/physicalRailHarness';

test('an embedded saved report never moves its title into a parent route header', async () => {
  const controller = createNavigationController('embedded');
  const view = await render(
    <SafeAreaInsetsContext.Provider value={ordinary.safeAreaInsets}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        surface={NavigationGlassFallbackSurface}
      >
        {() => (
          <NavigationRouteScrollView>
            <SavedReportDetail
              testID="embedded-report"
              kind="daily_report"
              metadata={null}
            >
              <View testID="embedded-body" />
            </SavedReportDetail>
          </NavigationRouteScrollView>
        )}
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>,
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
    expect(
      screen.queryByTestId('navigation-registered-heading-band'),
    ).toBeNull();
    const report = within(screen.getByTestId('embedded-report'));
    expect(report.getByTestId('embedded-report-title')).toBeVisible();
    expect(report.getByTestId('embedded-body')).toBeVisible();
    expect(
      StyleSheet.flatten(
        screen.getByTestId('navigation-content-region').props.style,
      ).top,
    ).toBe(ordinary.safeAreaInsets.top);
  } finally {
    await view.unmount();
  }
});
