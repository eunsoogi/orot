import {
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  StyleSheet,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import {
  FloatingSettingsInsetContext,
  useFloatingSettingsInset,
} from '../layout/floatingSettingsInset';
import {
  NavigationFloatingRouteTitle,
  NavigationRouteFloatingHeaderLeading,
  useNavigationRouteFloatingHeader,
  useNavigationRouteFloatingHeaderAvailable,
} from './NavigationRouteFloatingHeader';
import type { NavigationGeometryRect } from './navigationGeometry';
import {
  RegisteredHeaderLaneContext,
  type RegisteredHeaderLaneReporter,
} from './navigationRegisteredHeaderLane';
import { useNavigationActionPlacement } from './useNavigationActionPlacement';
import { sameFrame } from './navigationViewportMeasurement';

type HeadingInsets = Pick<ViewStyle, 'paddingTop' | 'paddingHorizontal'>;

interface RegisteredHeadingOptions {
  readonly gap: number;
  readonly maxWidth?: number;
  readonly enabled?: boolean;
  /** The route's existing heading gutters, not action-dependent padding. */
  readonly insets?: HeadingInsets;
}

/** Move the existing page title into the shared scroll-hosted header only
 * on compact routes with an actual slot. The caller transfers its existing
 * spacing rather than adding an action row or copying the title. */
export function useNavigationRegisteredRouteHeading(
  heading: ReactNode,
  { gap, maxWidth, enabled = true, insets }: RegisteredHeadingOptions,
) {
  const canFloat = useNavigationRouteFloatingHeaderAvailable();
  const binding = useContext(RegisteredHeaderLaneContext);
  return useNavigationRouteFloatingHeader(
    <RegisteredHeaderBand
      style={[
        insets ?? pageHeadingStyles.inset,
        { paddingBottom: gap },
        maxWidth !== undefined && [styles.centered, { maxWidth }],
      ]}
    >
      <NavigationFloatingRouteTitle>{heading}</NavigationFloatingRouteTitle>
    </RegisteredHeaderBand>,
    enabled && canFloat && binding !== undefined,
  );
}

/** Measure the same heading in a non-interactive sibling, independently of
 * the visible header's mount. Only the current probe can move that title. */
export function useProbedNavigationRouteHeading(
  heading: ReactNode,
  {
    enabled,
    gap,
    insets,
    probeTitle,
  }: RegisteredHeadingOptions & {
    readonly probeTitle: ReactNode;
  },
) {
  const binding = useContext(RegisteredHeaderLaneContext);
  const canFloat = useNavigationRouteFloatingHeaderAvailable();
  const leading = useContext(NavigationRouteFloatingHeaderLeading);
  const floatingSettingsInset = useFloatingSettingsInset();
  const { width, height, fontScale } = useWindowDimensions();
  const active = Boolean(enabled && canFloat && binding && !leading?.height);
  const key = `${binding?.attachmentKey}:${width}:${height}:${fontScale}`;
  const probe = useMemo(() => ({ key, active }), [key, active]);
  const bandStyle = [insets ?? pageHeadingStyles.inset, { paddingBottom: gap }];
  const floating = useNavigationRouteFloatingHeader(
    <View style={bandStyle}>
      <View style={styles.title}>
        <NavigationFloatingRouteTitle>{heading}</NavigationFloatingRouteTitle>
      </View>
    </View>,
    active && binding?.fittedProbe === probe,
  );
  return {
    floating,
    measurement: active ? (
      <View
        key={key}
        collapsable={false}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.probe}
        testID="navigation-route-heading-fit-probe"
      >
        <FloatingSettingsInsetContext.Provider value={floatingSettingsInset}>
          <RegisteredHeaderBand style={bandStyle} probe={probe}>
            <NavigationFloatingRouteTitle>
              {probeTitle}
            </NavigationFloatingRouteTitle>
          </RegisteredHeaderBand>
        </FloatingSettingsInsetContext.Provider>
      </View>
    ) : null,
  };
}

/** Lend a title already pinned by its own surface. No standard scroll host
 * is created and the pinned heading keeps its real size and native parent. */
export function NavigationPinnedRouteHeading({
  children,
  topGutter,
}: {
  readonly children: ReactNode;
  readonly topGutter: number;
}) {
  const canFloat = useNavigationActionPlacement() === 'header';
  const binding = useContext(RegisteredHeaderLaneContext);
  return canFloat && binding !== undefined ? (
    <RegisteredHeaderBand topGutter={topGutter}>
      {children}
    </RegisteredHeaderBand>
  ) : (
    children
  );
}

type RegisteredHeaderBandProps = {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly topGutter?: number;
  readonly probe?: object;
};

function RegisteredHeaderBand(props: RegisteredHeaderBandProps) {
  const binding = useContext(RegisteredHeaderLaneContext);
  // Mount new native layout witnesses after actual window replacement even
  // when both title and band report numerically identical rectangles.
  return (
    <MeasuredHeaderBand
      {...props}
      key={binding?.attachmentKey}
      report={binding?.report}
    />
  );
}

function MeasuredHeaderBand({
  children,
  style,
  topGutter,
  report,
  probe,
}: RegisteredHeaderBandProps & {
  readonly report?: RegisteredHeaderLaneReporter;
}) {
  const band = useRef<ComponentRef<typeof View>>(null);
  const leadingHeight = useContext(
    NavigationRouteFloatingHeaderLeading,
  )?.height;
  const [observed, setBounds] = useState<{
    readonly leadingHeight?: number;
    readonly bounds: NavigationGeometryRect;
  }>();
  const bounds =
    observed?.leadingHeight === leadingHeight ? observed?.bounds : undefined;
  const [title, setTitle] = useState<NavigationGeometryRect>();
  const painted = useRef<{
    readonly band?: NavigationGeometryRect;
    readonly title?: NavigationGeometryRect;
    readonly retire?: () => void;
  }>({});
  useLayoutEffect(() => {
    const retire =
      bounds && title ? report?.(band, title, topGutter, probe) : undefined;
    painted.current = { band: bounds, title, retire };
    return () => {
      if (painted.current.retire === retire) painted.current = {};
      retire?.();
    };
  }, [bounds, report, title, topGutter, probe]);
  return (
    <View
      collapsable={false}
      onLayout={({ nativeEvent: { layout } }) => {
        // A queued predecessor frame cannot re-admit a title now below a
        // taller profile. The stock used band follows its own leading sibling.
        if (
          leadingHeight !== undefined &&
          Math.abs(layout.y - leadingHeight) > 0.5
        )
          return;
        if (!painted.current.band || !sameFrame(painted.current.band, layout))
          painted.current.retire?.();
        setBounds(previous =>
          previous?.leadingHeight === leadingHeight &&
          previous &&
          sameFrame(previous.bounds, layout)
            ? previous
            : { bounds: layout, leadingHeight },
        );
      }}
      pointerEvents="box-none"
      style={style}
      ref={band}
      testID="navigation-registered-heading-band"
    >
      <View
        onLayout={({ nativeEvent: { layout } }) => {
          if (
            !painted.current.title ||
            !sameFrame(painted.current.title, layout)
          )
            painted.current.retire?.();
          setTitle(previous =>
            previous && sameFrame(previous, layout) ? previous : layout,
          );
        }}
        style={styles.title}
        testID="navigation-registered-heading-title"
      >
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { alignSelf: 'center', width: '100%' },
  probe: { position: 'absolute', top: 0, left: 0, right: 0, opacity: 0 },
  title: { alignSelf: 'flex-start', maxWidth: '100%' },
});
