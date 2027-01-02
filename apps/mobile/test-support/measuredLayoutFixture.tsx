import type { ReactNode, ReactElement } from 'react';
import { Dimensions } from 'react-native';
import type { NavigationGeometryInsets } from '../src/navigation/navigationGeometryContracts';
import { NavigationGeometryProvider } from '../src/navigation/NavigationGeometryProvider';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  NavigationLocalSurfaceContext,
  type NavigationLocalSurfaceInitialMetrics,
} from '../src/navigation/NavigationLocalSurfaceContext';

/** Synthetic geometry for pure layout fixtures; no native attachment authority. */
export function withMeasuredLayout(
  children: ReactNode,
  metrics: NavigationLocalSurfaceInitialMetrics,
) {
  return (
    <NavigationLocalSurfaceContext.Provider
      value={{ metric: null, displayed: { source: 'initial', metrics } }}
    >
      {children}
    </NavigationLocalSurfaceContext.Provider>
  );
}

/** Existing default synthetic test viewport (the legacy fixture used 320×640). */
export const defaultMeasuredFixtureMetrics: NavigationLocalSurfaceInitialMetrics =
  {
    frame: { x: 0, y: 0, width: 320, height: 640 },
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
  };
export function MeasuredFixtureProvider({
  children,
  initialMetrics = defaultMeasuredFixtureMetrics,
}: {
  readonly children: ReactNode;
  readonly initialMetrics?: NavigationLocalSurfaceInitialMetrics;
}) {
  return withMeasuredLayout(children, initialMetrics);
}

/** The actual native window observer with the pre-existing synthetic local seed. */
export function MeasuredFixtureGeometry({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <NavigationGeometryProvider
      initialLocalMetrics={defaultMeasuredFixtureMetrics}
    >
      {children}
    </NavigationGeometryProvider>
  );
}

/** Exact synthetic inset input for existing layout-only tests. The frame is the
 * test runner's window (or caller's explicit measured frame), never a live
 * native receipt; this replaces tests that formerly injected only insets. */
export function MeasuredInsetsFixture({
  children,
  value,
  frame,
}: {
  readonly children: ReactNode;
  readonly value: NavigationGeometryInsets;
  readonly frame?: NavigationLocalSurfaceInitialMetrics['frame'];
}) {
  const { width, height } = Dimensions.get('window');
  return withMeasuredLayout(children, {
    frame: frame ?? { x: 0, y: 0, width, height },
    insets: value,
  });
}

/** Let the actual app owners admit a synthetic local measurement. Every owner
 * receives an explicit event, rather than mocking away its mount boundary. */
export async function renderMeasuredLayout(
  children: ReactElement,
  read: () => NavigationLocalSurfaceInitialMetrics,
) {
  const view = await render(children);
  let revision = 0;
  const measure = async () => {
    revision += 1;
    for (const id of [
      'navigation-window-geometry-sensor',
      'navigation-local-surface-sensor',
    ]) {
      for (const sensor of screen.queryAllByTestId(id, {
        includeHiddenElements: true,
      })) {
        await fireEvent(sensor, 'localSurfaceChange', {
          nativeEvent: { generation: 1, revision, ...read() },
        });
      }
    }
  };
  await measure();
  return {
    ...view,
    rerender: async (next: ReactElement) => {
      await view.rerender(next);
      await measure();
    },
  };
}
