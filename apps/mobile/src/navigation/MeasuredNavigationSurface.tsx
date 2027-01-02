import { useCallback, useState, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  type SafeAreaInsetsChangeEvent,
  type ViewProps,
} from 'react-native';
import { NavigationGeometryProvider } from './NavigationGeometryProvider';
import {
  NativeNavigationLocalSurfaceView,
  NavigationLocalSurfaceContext,
  useNavigationLocalSurfaceDisplay,
  useNavigationLocalSurfaceOwner,
  useNavigationLocalSurfaceVisualInsets,
  type NavigationLocalSurfaceInitialMetrics,
} from './NavigationLocalSurfaceContext';
import type { NavigationGeometryInsets } from './navigationGeometryContracts';

export type NavigationSurfaceEdge = keyof NavigationGeometryInsets;
const allEdges: readonly NavigationSurfaceEdge[] = [
  'top',
  'right',
  'bottom',
  'left',
];

/** Measures the existing window owner before mounting its surface. An explicit
 * initial metric belongs only to this mount; inherited display is not a live
 * native attachment receipt. */
export function MeasuredWindowLayout({
  children,
  initialMetrics,
}: {
  readonly children: ReactNode;
  readonly initialMetrics?: NavigationLocalSurfaceInitialMetrics;
}) {
  const inherited = useNavigationLocalSurfaceDisplay()?.metrics;
  return (
    <NavigationGeometryProvider
      initialLocalMetrics={initialMetrics ?? inherited}
    >
      <MeasuredLayoutContents>{children}</MeasuredLayoutContents>
    </NavigationGeometryProvider>
  );
}

function MeasuredLayoutContents({
  children,
}: {
  readonly children: ReactNode;
}) {
  // Keep the existing first-mount admission: do not paint with invented zero
  // insets, and never unmount settled descendants on a detached sensor.
  return useNavigationLocalSurfaceDisplay() ? children : null;
}

/** Local controller surface for a contained route or standalone reader. It
 * observes only its own view, without introducing another window/rail owner. */
export function MeasuredLocalLayout({
  children,
  initialMetrics,
  style,
}: {
  readonly children: ReactNode;
  readonly initialMetrics?: NavigationLocalSurfaceInitialMetrics;
  readonly style?: ViewProps['style'];
}) {
  const inherited = useNavigationLocalSurfaceDisplay()?.metrics;
  const { value, receive, receiveVisualInsets } =
    useNavigationLocalSurfaceOwner(initialMetrics ?? inherited);
  return (
    <View
      style={[styles.fill, style]}
      experimental_onSafeAreaInsetsChange={receiveVisualInsets}
    >
      <NavigationLocalSurfaceContext.Provider value={value}>
        <MeasuredLayoutContents>{children}</MeasuredLayoutContents>
        {NativeNavigationLocalSurfaceView ? (
          <NativeNavigationLocalSurfaceView
            collapsable={false}
            pointerEvents="none"
            accessible={false}
            accessibilityElementsHidden
            style={StyleSheet.absoluteFill}
            testID="navigation-local-surface-sensor"
            onLocalSurfaceChange={receive}
          />
        ) : null}
      </NavigationLocalSurfaceContext.Provider>
    </View>
  );
}

export function useOptionalMeasuredInsets() {
  return useNavigationLocalSurfaceDisplay()?.metrics.insets ?? null;
}

/** Required only inside a measured app layout owner, not as window-wide defaults. */
export function useMeasuredSurfaceMetrics() {
  const display = useNavigationLocalSurfaceDisplay();
  if (!display)
    throw new Error('Measured layout is not available in this surface.');
  return display.metrics;
}

export function useMeasuredSurfaceInsets() {
  return useMeasuredSurfaceMetrics().insets;
}

export function useMeasuredSurfaceFrame() {
  return useMeasuredSurfaceMetrics().frame;
}

/** The existing app layouts reserve only selected physical edges. Only two
 * callers have base padding, given explicitly by their owning layout; never
 * infer arbitrary styles or emulate package-specific edge modes. */
export function measuredSurfaceEdgePadding(
  insets: NavigationGeometryInsets,
  edges: readonly NavigationSurfaceEdge[],
  base?: Partial<NavigationGeometryInsets>,
) {
  const included = (edge: NavigationSurfaceEdge) => edges.includes(edge);
  return {
    ...(included('top') ? { paddingTop: insets.top + (base?.top ?? 0) } : {}),
    ...(included('right')
      ? { paddingRight: insets.right + (base?.right ?? 0) }
      : {}),
    ...(included('bottom')
      ? { paddingBottom: insets.bottom + (base?.bottom ?? 0) }
      : {}),
    ...(included('left')
      ? { paddingLeft: insets.left + (base?.left ?? 0) }
      : {}),
  };
}

type MeasuredSurfaceContentProps = ViewProps & {
  readonly edges?: readonly NavigationSurfaceEdge[];
  readonly basePadding?: Partial<NavigationGeometryInsets>;
  /** Raw native Modals can be outside the measured view's native ancestry. */
  readonly selfVisualInsets?: boolean;
};

export function MeasuredSurfaceContent({
  selfVisualInsets = false,
  ...props
}: MeasuredSurfaceContentProps) {
  return selfVisualInsets ? (
    <SelfVisualSurfaceContent {...props} />
  ) : (
    <ContextVisualSurfaceContent {...props} />
  );
}

type SurfaceContentProps = Omit<
  MeasuredSurfaceContentProps,
  'selfVisualInsets'
>;

/** Preserve the raw Modal's self-view geometry; the official synchronous View
 * event occurs before display. Until the first event, retain the existing style,
 * not an inherited measurement, and do not gate or remount the children. */
function SelfVisualSurfaceContent({
  edges = allEdges,
  basePadding,
  style,
  ...props
}: SurfaceContentProps) {
  const [insets, setInsets] = useState<NavigationGeometryInsets | null>(null);
  const receive = useCallback(
    ({ nativeEvent }: SafeAreaInsetsChangeEvent) =>
      setInsets(nativeEvent.insets),
    [],
  );
  return (
    <View
      {...props}
      experimental_onSafeAreaInsetsChange={receive}
      style={
        insets
          ? [style, measuredSurfaceEdgePadding(insets, edges, basePadding)]
          : style
      }
    />
  );
}

function ContextVisualSurfaceContent({
  edges = allEdges,
  basePadding,
  style,
  ...props
}: SurfaceContentProps) {
  const measuredInsets = useMeasuredSurfaceInsets();
  const visualInsets = useNavigationLocalSurfaceVisualInsets();
  return (
    <View
      {...props}
      style={[
        style,
        measuredSurfaceEdgePadding(
          visualInsets ?? measuredInsets,
          edges,
          basePadding,
        ),
      ]}
    />
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
