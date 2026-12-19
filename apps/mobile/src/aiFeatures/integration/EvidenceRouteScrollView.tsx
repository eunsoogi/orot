import { useState, type ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewProps,
  type LayoutChangeEvent,
} from 'react-native';
import { useNavigationEdgeVerticalScroll } from '../../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../../navigation/useNavigationContentInset';
import { NavigationRouteFloatingHeaderHost } from '../../navigation/NavigationRouteFloatingHeader';
import { useProbedNavigationRouteHeading } from '../../navigation/NavigationRegisteredRouteHeading';
import { EvidenceSourceHeading } from './EvidenceSourceHeading';
import { usePersonalSourceMeasuredScroll } from './PersonalSourceModalMeasurement';

interface EvidenceRouteLane {
  readonly width: number;
  readonly leftGutter: number;
  readonly rightGutter: number;
}

/** The production route may borrow the rail; a nested or standalone reader
 * cannot. Measure outside the compensated native scroll view. */
export function EvidenceRouteScrollView({
  routeKey,
  localSheet,
  routeGutter = 20,
  heading,
  lendHeading = false,
  children,
  style,
  contentContainerStyle,
  ...props
}: Omit<ScrollViewProps, 'children'> & {
  readonly localSheet?: boolean;
  readonly routeKey?: string;
  readonly routeGutter?: number;
  /** Null keeps the same scroll host mounted without a heading to place. */
  readonly heading?: ReactNode;
  readonly lendHeading?: boolean;
  readonly children: ReactNode | ((lane: EvidenceRouteLane) => ReactNode);
}) {
  const [width, setWidth] = useState(0);
  const measure = usePersonalSourceMeasuredScroll(
    Boolean(localSheet && heading === undefined),
  );
  const inset = useNavigationContentInset();
  const [headerScroll] = useState(createEvidenceHeaderScroll);
  const lane = {
    width: routeKey && !localSheet ? width : 0,
    leftGutter: inset.paddingLeft ?? routeGutter,
    rightGutter: inset.paddingRight ?? routeGutter,
  };
  const edge = useNavigationEdgeVerticalScroll({
    ownerWidth: lane.width,
    trailingPadding: lane.rightGutter,
  });
  const frame = {
    style: styles.fill,
    testID: props.testID ? `${props.testID}-owner` : undefined,
    onLayout: (event: LayoutChangeEvent) =>
      setWidth(event.nativeEvent.layout.width),
  };
  const body = typeof children === 'function' ? children(lane) : children;
  const shared = {
    ...props,
    ...edge.indicatorProps,
    style: [style, edge.scrollViewStyle],
    contentContainerStyle: [
      contentContainerStyle,
      !localSheet && inset,
      edge.contentStyle,
    ],
  };
  return (
    <View {...frame}>
      {heading === undefined ? (
        <ScrollView
          {...shared}
          {...(measure && {
            ref: measure.ref,
            onLayout: (event: LayoutChangeEvent) => {
              measure.layout();
              props.onLayout?.(event);
            },
            onContentSizeChange: (contentWidth: number, height: number) => {
              measure.layout();
              props.onContentSizeChange?.(contentWidth, height);
            },
            onScroll: (
              event: Parameters<NonNullable<ScrollViewProps['onScroll']>>[0],
            ) => {
              measure.scroll(event);
              props.onScroll?.(event);
            },
            bounces: false,
          })}
        >
          {body}
        </ScrollView>
      ) : (
        <NavigationRouteFloatingHeaderHost scroll={headerScroll}>
          <EvidencePageScroll
            {...shared}
            heading={heading}
            lendHeading={lendHeading}
            scrollEventThrottle={props.scrollEventThrottle ?? 16}
            onScroll={event => {
              headerScroll.advance(event.nativeEvent.contentOffset.y);
              props.onScroll?.(event);
            }}
          >
            {body}
          </EvidencePageScroll>
        </NavigationRouteFloatingHeaderHost>
      )}
    </View>
  );
}

/** Lend only the already occupied heading gutter to the measured action host. */
function EvidencePageScroll({
  heading,
  lendHeading,
  children,
  contentContainerStyle,
  ...props
}: ScrollViewProps & {
  readonly heading: ReactNode;
  readonly lendHeading: boolean;
}) {
  const {
    gap,
    paddingTop,
    paddingHorizontal,
    paddingLeft,
    paddingRight,
    paddingStart,
    paddingEnd,
  } = StyleSheet.flatten(contentContainerStyle) ?? {};
  const insets = {
    paddingTop,
    paddingHorizontal,
    paddingLeft,
    paddingRight,
    paddingStart,
    paddingEnd,
  };
  const { floating, measurement } = useProbedNavigationRouteHeading(heading, {
    enabled: lendHeading && Boolean(heading),
    gap: typeof gap === 'number' ? gap : 0,
    insets,
    probeTitle: <EvidenceSourceHeading page measurement />,
  });
  return (
    <>
      {measurement}
      <ScrollView
        {...props}
        contentContainerStyle={[
          contentContainerStyle,
          floating && styles.transferredHeadingInset,
        ]}
      >
        {floating ? null : heading}
        {children}
      </ScrollView>
    </>
  );
}

/** A single route-owned outlet tracks native scroll without rerendering its reader. */
function createEvidenceHeaderScroll() {
  let offset = 0;
  let observe: (() => void) | undefined;
  return {
    readOffset: () => offset,
    observeViewportScroll(listener: () => void) {
      observe = listener;
      return () => {
        if (observe === listener) observe = undefined;
      };
    },
    advance(value: number) {
      if (!Number.isFinite(value) || value === offset) return;
      offset = value;
      observe?.();
    },
  };
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  transferredHeadingInset: { paddingTop: 0 },
});
