import { fireEvent, render, screen } from '@testing-library/react-native';
import { useContext } from 'react';
import { Text, View } from 'react-native';
import { openGeometry } from '../__fixtures__/navigationOpenGeometry';
import { NavigationGeometryProvider } from '../NavigationGeometryProvider';
import { NavigationViewport } from '../NavigationViewport';
import { useNavigationContentFrame } from '../navigationContentFrame';
import { NavigationRootLayoutContext } from '../navigationRootLayout';
import { useNavigationContentInset } from '../useNavigationContentInset';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

function ViewportProbe() {
  const root = useContext(NavigationRootLayoutContext);
  const frame = useNavigationContentFrame();
  const inset = useNavigationContentInset();
  return (
    <Text testID="viewport-reading">
      {JSON.stringify({
        placement: root.placement,
        frame,
        end: inset.paddingBottom,
      })}
    </Text>
  );
}

/** Covers the mounted consumer with a synthetic native signal and a measured keyboard contraction. */
test('switches from a stale side rail to bottom navigation without restoring the full-height viewport', async () => {
  await render(
    <NavigationGeometryProvider>
      <NavigationViewport childHandlesSafeArea actionBar={<View />}>
        <ViewportProbe />
      </NavigationViewport>
    </NavigationGeometryProvider>,
  );
  const sensor = screen.getByTestId('navigation-window-geometry-sensor');
  const viewport = screen.getByTestId('navigation-visible-viewport');
  const content = screen.getByTestId('navigation-content-region');
  const overlay = screen.getByTestId('navigation-action-bar-overlay');
  const { windowBounds } = openGeometry;
  const topBand = { ...windowBounds, height: 42 };
  const sideRail = { x: 880, y: 178, width: 48, height: 260 };
  const native = (systemTopBarFrame?: typeof topBand) =>
    fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        ...openGeometry,
        safeAreaInsets: { top: 0, right: 0, bottom: 34, left: 0 },
        reservedRegions: [],
        hasHinge: true,
        navigationSide: 'right',
        navigationFrame: sideRail,
        systemTopBarFrame,
      },
    });
  const measure = (height: number) =>
    fireEvent(viewport, 'layout', {
      nativeEvent: { layout: { ...windowBounds, height } },
    });
  const measureAction = async (top: number, bottom: number, action: number) => {
    await fireEvent(content, 'layout', {
      nativeEvent: {
        layout: { x: 0, y: top, width: 951, height: bottom - top },
      },
    });
    await fireEvent(overlay, 'layout', {
      nativeEvent: {
        layout: { x: 0, y: bottom - action, width: 951, height: action },
      },
    });
  };
  const read = () =>
    JSON.parse(screen.getByTestId('viewport-reading').props.children);

  await native();
  await measure(420);
  const side = read();
  expect(side).toMatchObject({
    placement: 'right',
    frame: {
      side: 'right',
      navigationFrame: sideRail,
      availableContentFrame: { y: 0, height: 420 },
    },
    end: 16,
  });
  expect(side.frame.availableContentFrame.width).toBeLessThan(
    windowBounds.width,
  );

  // The window and keyboard measurement stay fixed while the indicator moves.
  await native(topBand);
  expect(read()).toMatchObject({
    placement: 'bottom',
    frame: {
      side: 'bottom',
      navigationFrame: null,
      systemIndicatorAtTop: true,
      availableContentFrame: { x: 0, y: 42, width: 951, height: 378 },
    },
    // Pending bar layout still reserves its fallback height and the scroll gap.
    end: 68,
  });
  await measureAction(42, 420, 48);
  expect(read().end).toBe(64);

  await native();
  await measureAction(0, 420, 0);
  expect(read()).toEqual(side);
  await measure(windowBounds.height);
  expect(read()).toMatchObject({
    placement: 'right',
    frame: { availableContentFrame: { height: 669 } },
    end: 50,
  });
});
