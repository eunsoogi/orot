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
import { usePersonalSourceHeading } from './PersonalSourceHeading';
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
  readonly children: ReactNode | ((lane: EvidenceRouteLane) => ReactNode);
}) {
  const [width, setWidth] = useState(0);
  const sheetHeading = usePersonalSourceHeading(
    Boolean(localSheet && heading === undefined),
  );
  const measure = usePersonalSourceMeasuredScroll(
    Boolean(localSheet && heading === undefined),
  );
  const inset = useNavigationContentInset();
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
          {sheetHeading}
          {body}
        </ScrollView>
      ) : (
        <ScrollView {...shared}>
          {heading}
          {body}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
});
