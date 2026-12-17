import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text, View } from 'react-native';
import {
  NavigationActionBar,
  type NavigationSurfaceProps,
} from '../NavigationActionBar';
import { createNavigationController } from '../navigationController';
import { NavigationGeometryProvider } from '../NavigationGeometryProvider';
import { NavigationRootLayoutContext } from '../navigationRootLayout';
import { DockedKeyboardContext } from '../useDockedKeyboardPadding';

function Surface({ actions, testID, layoutMode }: NavigationSurfaceProps) {
  return (
    <View testID={testID} accessibilityHint={layoutMode}>
      <Text>{actions?.map(a => a.id).join(',')}</Text>
    </View>
  );
}

test.each(['left', 'right'] as const)(
  'registered %s rail restores reachable root actions when the own keyboard is outside its measured axis',
  async side => {
    const controller = createNavigationController('home');
    await render(
      <NavigationGeometryProvider>
        <NavigationRootLayoutContext.Provider
          value={{
            placement: 'right',
            railSide: side,
            windowHeight: 600,
            contentWidth: 940,
            railTopInset: 132,
            railBottomInset: 42,
            railRightInset: 12,
            reservedRightWidth: side === 'right' ? 60 : 0,
            reservedLeftWidth: side === 'left' ? 60 : 0,
            systemBottomInset: 30,
          }}
        >
          <DockedKeyboardContext.Provider
            value={{ visible: true, height: 324 }}
          >
            <NavigationActionBar
              controller={controller}
              safeAreaHandledByParent
              rootTabs={{ activeTab: 'diet', onSelect: jest.fn() }}
              surface={Surface}
            />
          </DockedKeyboardContext.Provider>
        </NavigationRootLayoutContext.Provider>
      </NavigationGeometryProvider>,
    );
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    const emit = (event: object) =>
      fireEvent(sensor, 'geometryChange', { nativeEvent: event });
    const geometry = {
      windowBounds: { x: 0, y: 0, width: 1000, height: 600 },
      safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
      hasHinge: true,
      reservedRegionsSupported: true,
      reservedRegions: [],
      navigationSide: side,
      navigationFrame: {
        x: side === 'left' ? 12 : 940,
        y: 90,
        width: 48,
        height: 440,
      },
      dockedKeyboardFrame: { x: 100, y: 276, width: 800, height: 324 },
    };
    const hasTabs = () => screen.queryByText(/tab-overview,tab-diet/);
    expect(hasTabs()).toBeNull();
    await emit(geometry);
    expect(hasTabs()).toBeTruthy();
    await emit({ ...geometry, hingeObservationPending: true });
    expect(hasTabs()).toBeNull();
    await emit({
      ...geometry,
      dockedKeyboardFrame: { x: 0, y: 276, width: 1000, height: 324 },
    });
    expect(hasTabs()).toBeNull();
  },
);
