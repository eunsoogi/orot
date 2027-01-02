import { type ComponentType, type ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';
import {
  useNavigationLocalSurfaceDisplay,
  type NavigationLocalSurfaceInitialMetrics,
} from '../src/navigation/NavigationLocalSurfaceContext';
import type { NavigationGeometryInsets } from '../src/navigation/navigationGeometryContracts';
import {
  defaultMeasuredFixtureMetrics,
  withMeasuredLayout,
} from './measuredLayoutFixture';

type Children = { children?: ReactNode };
type FixtureProps = Children & {
  initialMetrics?: NavigationLocalSurfaceInitialMetrics;
  style?: ViewProps['style'];
};
type SurfaceProps = ViewProps & {
  edges?: readonly string[];
  basePadding?: Partial<NavigationGeometryInsets>;
};
function Wrapper({ children }: Children) {
  return <>{children}</>;
}
function Surface({ children, testID, style }: SurfaceProps) {
  return (
    <View testID={testID} style={style}>
      {children}
    </View>
  );
}
function EdgeSurface({ children, edges, style, testID }: SurfaceProps) {
  return (
    <View accessibilityHint={edges?.join(',')} style={style} testID={testID}>
      {children}
    </View>
  );
}
function PlainSurface({ children }: Children) {
  return <View>{children}</View>;
}

/** Existing synthetic Yoga fixture models selected edges explicitly. Actual
 * measured padding/attachment is tested by the real mounted owner suites. */
const FixtureEdgeView = View as ComponentType<
  ViewProps & { edges: readonly string[] }
>;
function LayoutGeometrySurface({
  children,
  edges = ['top', 'right', 'bottom', 'left'],
  basePadding: _base,
  ...props
}: SurfaceProps) {
  return (
    <FixtureEdgeView {...props} edges={edges}>
      {children}
    </FixtureEdgeView>
  );
}

function mockWindowOwner(
  read: () => NavigationLocalSurfaceInitialMetrics | undefined,
) {
  const actual = jest.requireActual(
    '../src/navigation/MeasuredNavigationSurface',
  ) as typeof import('../src/navigation/MeasuredNavigationSurface');
  // Keep the actual window/rail observer for mounted route tests; only its
  // local layout seed is synthetic, exactly as the old provider fixture was.
  return function FixtureWindowOwner({
    children,
    initialMetrics,
  }: FixtureProps) {
    const parent = useNavigationLocalSurfaceDisplay()?.metrics;
    return (
      <actual.MeasuredWindowLayout
        initialMetrics={initialMetrics ?? parent ?? read()}
      >
        {children}
      </actual.MeasuredWindowLayout>
    );
  };
}

/** Inline fixtures retain their exact historical synthetic values. */
export function fixtureWindowOwner(
  readInsets: () => NavigationGeometryInsets,
  readFrame: () => NavigationLocalSurfaceInitialMetrics['frame'] = () =>
    defaultMeasuredFixtureMetrics.frame,
) {
  return mockWindowOwner(() => ({ frame: readFrame(), insets: readInsets() }));
}
export function optionalFixtureInsets(
  fallback: NavigationGeometryInsets | null,
) {
  return () => useNavigationLocalSurfaceDisplay()?.metrics.insets ?? fallback;
}

/** Reuse the former default synthetic frame and inset fixture; no external mock
 * package and no fake native attachment authority. */
export function safeAreaMock() {
  const actual = jest.requireActual(
    '../src/navigation/MeasuredNavigationSurface',
  ) as typeof import('../src/navigation/MeasuredNavigationSurface');
  const read = () => defaultMeasuredFixtureMetrics;
  return {
    ...actual,
    useOptionalMeasuredInsets: () =>
      useNavigationLocalSurfaceDisplay()?.metrics.insets ?? null,
    useMeasuredSurfaceInsets: () =>
      useNavigationLocalSurfaceDisplay()?.metrics.insets ?? read().insets,
    useMeasuredSurfaceFrame: () =>
      useNavigationLocalSurfaceDisplay()?.metrics.frame ?? read().frame,
    MeasuredWindowLayout: mockWindowOwner(read),
    MeasuredLocalLayout: ({ children, initialMetrics }: FixtureProps) =>
      withMeasuredLayout(children, initialMetrics ?? read()),
    MeasuredSurfaceContent: LayoutGeometrySurface,
  };
}

/** The two existing synthetic Yoga geometry suites supply changing viewport
 * and inset values; retain their exact frame/edge assumptions. */
export function layoutGeometryMock(
  readFrame: () => NavigationLocalSurfaceInitialMetrics['frame'],
  readInsets: () => NavigationGeometryInsets,
) {
  const area = safeAreaMock();
  return {
    ...area,
    useMeasuredSurfaceInsets: readInsets,
    useMeasuredSurfaceFrame: readFrame,
    MeasuredWindowLayout: fixtureWindowOwner(readInsets, readFrame),
  };
}

/** Preserve the old fixed values and whether a test explicitly drew a surface. */
export function fixedSafeAreaMock(bottom: number, showSurface = false) {
  const insets = { top: 0, left: 0, right: 0, bottom };
  const read = () => ({ frame: defaultMeasuredFixtureMetrics.frame, insets });
  return {
    useOptionalMeasuredInsets: () =>
      useNavigationLocalSurfaceDisplay()?.metrics.insets ?? insets,
    useMeasuredSurfaceInsets: () => insets,
    useMeasuredSurfaceFrame: () => defaultMeasuredFixtureMetrics.frame,
    MeasuredWindowLayout: mockWindowOwner(read),
    MeasuredLocalLayout: Wrapper,
    MeasuredSurfaceContent: showSurface ? Surface : Wrapper,
  };
}
export function measuredSafeAreaMock(bottom: number) {
  const area = fixedSafeAreaMock(bottom);
  return {
    ...area,
    useMeasuredSurfaceInsets: () => ({ ...area.useMeasuredSurfaceInsets() }),
  };
}
export function edgeSafeAreaMock(bottom?: number) {
  const area =
    bottom === undefined
      ? {
          useOptionalMeasuredInsets: () =>
            useNavigationLocalSurfaceDisplay()?.metrics.insets ?? null,
          MeasuredWindowLayout: mockWindowOwner(() => undefined),
          MeasuredLocalLayout: Wrapper,
        }
      : measuredSafeAreaMock(bottom);
  return { ...area, MeasuredSurfaceContent: EdgeSurface };
}
export function framedSafeAreaMock(
  frame:
    | { width: number; height: number }
    | (() => { width: number; height: number }),
  readInsets: () => NavigationGeometryInsets,
  exposeEdges = false,
) {
  const read = () => ({
    frame: { x: 0, y: 0, ...(typeof frame === 'function' ? frame() : frame) },
    insets: readInsets(),
  });
  return {
    useOptionalMeasuredInsets: readInsets,
    useMeasuredSurfaceInsets: readInsets,
    useMeasuredSurfaceFrame: () => read().frame,
    MeasuredWindowLayout: mockWindowOwner(read),
    MeasuredLocalLayout: Wrapper,
    MeasuredSurfaceContent: exposeEdges ? EdgeSurface : PlainSurface,
  };
}
