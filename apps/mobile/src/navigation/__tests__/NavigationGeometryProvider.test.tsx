import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  NavigationGeometryProvider,
  useNavigationGeometry,
} from '../NavigationGeometryProvider';
import type { NavigationGeometryPayload } from '../navigationGeometry';
import {
  useNavigationLocalSurface,
  useNavigationLocalSurfaceDisplay,
} from '../NavigationLocalSurfaceContext';
import { NavigationViewportContent } from '../NavigationViewportContent';
import {
  useMeasuredSurfaceInsets,
  useMeasuredSurfaceFrame,
} from '../MeasuredNavigationSurface';

function GeometryReadout() {
  const geometry = useNavigationGeometry();
  const [draft, setDraft] = useState('untouched');
  const local = useNavigationLocalSurface();
  const usableRegionCount = geometry?.usableRegions.length ?? 0;
  return (
    <View>
      <Text testID="geometry-readout">
        {geometry
          ? `${geometry.windowBounds.width}x${geometry.windowBounds.height}; regions=${usableRegionCount}`
          : 'geometry-pending'}
      </Text>
      <Text testID="draft-readout">{draft}</Text>
      <Text testID="local-readout">
        {local ? JSON.stringify(local) : 'local-pending'}
      </Text>
      <Pressable onPress={() => setDraft('edited')} testID="edit-draft">
        <Text>Edit draft</Text>
      </Pressable>
    </View>
  );
}

const basePayload: NavigationGeometryPayload = {
  windowBounds: { x: 0, y: 0, width: 400, height: 800 },
  safeAreaInsets: { top: 24, right: 12, bottom: 30, left: 12 },
  reservedRegionsSupported: false,
  reservedRegions: [],
};

test('publishes native geometry updates without resetting route-local state', async () => {
  await render(
    <NavigationGeometryProvider>
      <GeometryReadout />
    </NavigationGeometryProvider>,
  );

  expect(screen.getByText('geometry-pending')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('edit-draft'));

  const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  await fireEvent(sensor, 'geometryChange', { nativeEvent: basePayload });
  expect(screen.getByText('400x800; regions=1')).toBeTruthy();
  expect(screen.getByText('edited')).toBeTruthy();

  const expandedPayload: NavigationGeometryPayload = {
    ...basePayload,
    reservedRegionsSupported: true,
    reservedRegions: [
      {
        id: 'fold',
        kind: 'division',
        frame: { x: 195, y: 0, width: 10, height: 800 },
        margins: { top: 0, right: 0, bottom: 0, left: 0 },
        isActive: true,
      },
    ],
  };
  await fireEvent(sensor, 'geometryChange', { nativeEvent: expandedPayload });

  expect(screen.getByText('400x800; regions=2')).toBeTruthy();
  expect(screen.getByText('edited')).toBeTruthy();
});

test('local surface receipts are atomic and never replace window geometry or revive retired attachment', async () => {
  await render(
    <NavigationGeometryProvider>
      <GeometryReadout />
    </NavigationGeometryProvider>,
  );
  const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  await fireEvent(sensor, 'geometryChange', { nativeEvent: basePayload });
  await fireEvent.press(screen.getByTestId('edit-draft'));
  const first = {
    generation: 1,
    revision: 1,
    frame: { x: 20, y: 35, width: 300, height: 500 },
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  await fireEvent(sensor, 'localSurfaceChange', { nativeEvent: first });
  expect(screen.getByText(JSON.stringify(first))).toBeTruthy();
  const second = { ...first, revision: 2, frame: { ...first.frame, x: 28 } };
  await fireEvent(sensor, 'localSurfaceChange', { nativeEvent: second });
  expect(screen.getByText(JSON.stringify(second))).toBeTruthy();
  await fireEvent(sensor, 'localSurfaceChange', { nativeEvent: first });
  expect(screen.getByText(JSON.stringify(second))).toBeTruthy();
  await fireEvent(sensor, 'localSurfaceChange', {
    nativeEvent: { generation: 1, revision: 3, detached: true },
  });
  expect(screen.getByText('local-pending')).toBeTruthy();
  await fireEvent(sensor, 'localSurfaceChange', { nativeEvent: second });
  expect(screen.getByText('local-pending')).toBeTruthy();
  const third = { ...second, generation: 2, revision: 1 };
  await fireEvent(sensor, 'localSurfaceChange', { nativeEvent: third });
  await fireEvent(sensor, 'localSurfaceChange', {
    nativeEvent: { generation: 1, revision: 3, detached: true },
  });
  expect(screen.getByText(JSON.stringify(third))).toBeTruthy();
  expect(screen.getByText('400x800; regions=1')).toBeTruthy();
  expect(screen.getByText('edited')).toBeTruthy();
});

function RouteLocalReadout() {
  const metric = useNavigationLocalSurface();
  const displayed = useNavigationLocalSurfaceDisplay();
  const providerFrame = useMeasuredSurfaceFrame();
  const providerInsets = useMeasuredSurfaceInsets();
  return (
    <View>
      <Text testID="route-live">
        {metric ? JSON.stringify(metric) : 'route-pending'}
      </Text>
      <Text testID="route-display">{JSON.stringify(displayed)}</Text>
      <Text testID="route-original">
        {JSON.stringify({ frame: providerFrame, insets: providerInsets })}
      </Text>
    </View>
  );
}

test('nested route has its own initial and measured local domain; root stays distinct and actual layout consumes own latest reading', async () => {
  const frame = { x: 22, y: 31, width: 310, height: 480 };
  const zero = { top: 0, right: 0, bottom: 0, left: 0 };
  const initial = { frame, insets: zero };
  const page = await render(
    <NavigationGeometryProvider>
      <GeometryReadout />
      <NavigationViewportContent
        consumed
        safeAreaInsets={basePayload.safeAreaInsets}
        frame={frame}
        childHandlesSafeArea
      >
        <RouteLocalReadout />
      </NavigationViewportContent>
    </NavigationGeometryProvider>,
  );
  const read = (id: string) => screen.getByTestId(id).props.children;
  expect(read('route-live')).toBe('route-pending');
  expect(read('route-display')).toBe(
    JSON.stringify({ source: 'initial', metrics: initial }),
  );
  expect(read('route-original')).toBe(JSON.stringify(initial));
  const rootSensor = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  const routeSensor = screen.getByTestId('navigation-local-surface-sensor', {
    includeHiddenElements: true,
  });
  await fireEvent(rootSensor, 'geometryChange', { nativeEvent: basePayload });
  const root = {
    generation: 1,
    revision: 1,
    frame: basePayload.windowBounds,
    insets: basePayload.safeAreaInsets,
  };
  await fireEvent(rootSensor, 'localSurfaceChange', { nativeEvent: root });
  expect(read('local-readout')).toBe(JSON.stringify(root));
  expect(read('route-live')).toBe('route-pending');
  const route = {
    generation: 2,
    revision: 1,
    frame: { ...frame, x: 4, y: 8 },
    insets: zero,
  };
  await fireEvent(routeSensor, 'localSurfaceChange', { nativeEvent: route });
  expect(read('route-live')).toBe(JSON.stringify(route));
  expect(read('route-display')).toBe(
    JSON.stringify({ source: 'measured', metrics: route }),
  );
  expect(read('route-original')).toBe(
    JSON.stringify({ frame: route.frame, insets: route.insets }),
  );
  await fireEvent(routeSensor, 'localSurfaceChange', {
    nativeEvent: { generation: 2, revision: 2, detached: true },
  });
  expect(read('route-live')).toBe('route-pending');
  expect(read('route-display')).toBe(
    JSON.stringify({ source: 'retained', metrics: route }),
  );
  expect(read('local-readout')).toBe(JSON.stringify(root));
  expect(screen.getByText('400x800; regions=1')).toBeTruthy();
  await page.rerender(
    <NavigationGeometryProvider>
      <GeometryReadout />
      <NavigationViewportContent
        consumed={false}
        safeAreaInsets={basePayload.safeAreaInsets}
        frame={{ ...frame, x: 50 }}
        childHandlesSafeArea
      >
        <RouteLocalReadout />
      </NavigationViewportContent>
    </NavigationGeometryProvider>,
  );
  expect(read('route-display')).toBe(
    JSON.stringify({ source: 'retained', metrics: route }),
  );
  expect(read('route-original')).toBe(
    JSON.stringify({ frame: route.frame, insets: route.insets }),
  );
});
