import { useContext, useState, type ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useNavigationEdgeVerticalScroll } from './navigationEdgeScroll';
import { useNavigationContentInset } from './useNavigationContentInset';
import { NavigationRouteFloatingHeaderHost } from './NavigationRouteFloatingHeader';
import { useNavigationRegisteredRouteHeading } from './NavigationRegisteredRouteHeading';
import { NavigationCompactChromeContext } from './NavigationTopChrome';
import { createNavigationHeaderScroll } from './createNavigationHeaderScroll';

/** Owners inside adaptive lanes must measure the stable host, not the widened scroll. */
export function MeasuredRouteScrollView({
  children,
  testID,
  style,
  contentStyle,
  trailingGutter = 0,
  heading,
}: {
  readonly children: ReactNode;
  readonly testID: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly contentStyle?: StyleProp<ViewStyle>;
  readonly trailingGutter?: number;
  /** An existing natural title which may lend its own measured upper band. */
  readonly heading?: ReactNode;
}) {
  const inset = useNavigationContentInset();
  const [ownerWidth, setOwnerWidth] = useState(0);
  const [scroll] = useState(createNavigationHeaderScroll);
  const edge = useNavigationEdgeVerticalScroll({
    ownerWidth,
    trailingPadding: inset.paddingRight ?? trailingGutter,
  });
  const props = {
    ...edge.indicatorProps,
    contentContainerStyle: [contentStyle, inset, edge.contentStyle],
    style: [style, edge.scrollViewStyle],
    testID,
  };
  return (
    <View
      onLayout={event => setOwnerWidth(event.nativeEvent.layout.width)}
      style={styles.fill}
      testID={testID + '-host'}
    >
      {heading === undefined ? (
        <ScrollView {...props}>{children}</ScrollView>
      ) : (
        <NavigationRouteFloatingHeaderHost scroll={scroll}>
          <MeasuredHeadingScroll
            {...props}
            heading={heading}
            onScroll={scroll.onScroll}
            scrollEventThrottle={16}
          >
            {children}
          </MeasuredHeadingScroll>
        </NavigationRouteFloatingHeaderHost>
      )}
    </View>
  );
}

/** Move the actual title only while its registered actions need the existing band. */
function MeasuredHeadingScroll({
  heading,
  children,
  contentContainerStyle,
  ...props
}: ScrollViewProps & {
  readonly heading: ReactNode;
  readonly children: ReactNode;
}) {
  const chrome = useContext(NavigationCompactChromeContext);
  const content = StyleSheet.flatten(contentContainerStyle) ?? {};
  const insets = {
    paddingTop:
      content.paddingTop ?? content.paddingVertical ?? content.padding,
    paddingLeft:
      content.paddingLeft ?? content.paddingHorizontal ?? content.padding,
    paddingRight:
      content.paddingRight ?? content.paddingHorizontal ?? content.padding,
  };
  const hosted = useNavigationRegisteredRouteHeading(heading, {
    enabled: chrome.awaitingTopAperture || chrome.directCount === 0,
    gap: typeof content.gap === 'number' ? content.gap : 0,
    insets,
  });
  return (
    <ScrollView
      {...props}
      contentContainerStyle={[
        contentContainerStyle,
        hosted && styles.hostedBody,
      ]}
    >
      {hosted ? null : heading}
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  hostedBody: { paddingTop: 0 },
});
