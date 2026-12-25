import { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  Animated,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewProps,
} from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { useTopActionContentTop } from '../layout/useTopActionContentTop';

type Insets = {
  readonly left: number;
  readonly right: number;
  readonly mirrorIndicator: boolean;
};
type Metrics = {
  readonly viewport: number;
  readonly content: number;
  readonly top: number;
  readonly bottom: number;
};

export const DietEditorScrollInsetsContext = createContext<Insets | undefined>(
  undefined,
);

const emptyMetrics = { viewport: 0, content: 0, top: 0, bottom: 0 };
const edge = 3;

export function dietEditorIndicatorTrack({
  viewport,
  content,
  top,
  bottom,
}: Metrics) {
  const scrollHeight = content + top + bottom;
  const track = Math.max(0, viewport - edge * 2);
  if (viewport <= 0 || track <= 0 || scrollHeight <= viewport) return undefined;
  const height = Math.min(
    track,
    Math.max(18, (track * viewport) / scrollHeight),
  );
  return {
    height,
    travel: track - height,
    minimum: -top,
    maximum: scrollHeight - viewport - top,
  };
}

/** Extend only the actual scroll viewport beyond the side rail, not the form.
 * The form starts below the top buttons of the sheet and scrolls under them. */
export function DietEditorEdgeScrollView(props: ScrollViewProps) {
  const insets = useContext(DietEditorScrollInsetsContext);
  const contentTop = useTopActionContentTop();
  const placed =
    contentTop === undefined
      ? props
      : {
          ...props,
          contentContainerStyle: [
            props.contentContainerStyle,
            { paddingTop: contentTop },
          ],
        };
  return insets ? (
    <EdgeScrollView {...placed} insets={insets} />
  ) : (
    <ScrollView {...placed} />
  );
}

function EdgeScrollView({
  insets,
  style,
  contentContainerStyle,
  children,
  onScroll,
  onLayout,
  onContentSizeChange,
  showsVerticalScrollIndicator,
  scrollEventThrottle,
  ...props
}: ScrollViewProps & { readonly insets: Insets }) {
  const [metrics, setMetrics] = useState<Metrics>(emptyMetrics);
  const offset = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mirror =
    insets.mirrorIndicator && showsVerticalScrollIndicator !== false;
  useEffect(
    () => () => {
      if (hide.current !== undefined) clearTimeout(hide.current);
      opacity.stopAnimation();
      opacity.setValue(0);
    },
    [mirror, opacity],
  );

  const thumb = mirror ? dietEditorIndicatorTrack(metrics) : undefined;
  const setMetric = (key: 'viewport' | 'content', value: number) => {
    setMetrics(previous =>
      previous[key] === value ? previous : { ...previous, [key]: value },
    );
  };

  return (
    <View
      style={[
        styles.viewport,
        style,
        { marginLeft: -insets.left, marginRight: -insets.right },
      ]}
    >
      <Animated.ScrollView
        {...props}
        style={styles.scroll}
        showsVerticalScrollIndicator={
          mirror ? false : showsVerticalScrollIndicator
        }
        automaticallyAdjustsScrollIndicatorInsets={false}
        scrollEventThrottle={
          mirror ? Math.min(scrollEventThrottle || 16, 16) : scrollEventThrottle
        }
        contentContainerStyle={{
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
        onLayout={event => {
          if (mirror) setMetric('viewport', event.nativeEvent.layout.height);
          onLayout?.(event);
        }}
        onContentSizeChange={(width, height) => {
          if (mirror) setMetric('content', height);
          onContentSizeChange?.(width, height);
        }}
        onScroll={
          mirror
            ? Animated.event(
                [{ nativeEvent: { contentOffset: { y: offset } } }],
                {
                  useNativeDriver: true,
                  listener: (
                    event: Parameters<
                      NonNullable<ScrollViewProps['onScroll']>
                    >[0],
                  ) => {
                    const { contentInset, contentSize, layoutMeasurement } =
                      event.nativeEvent;
                    const next = {
                      top: contentInset.top,
                      bottom: contentInset.bottom,
                      content: contentSize.height,
                      viewport: layoutMeasurement.height,
                    };
                    setMetrics(previous =>
                      previous.top === next.top &&
                      previous.bottom === next.bottom &&
                      previous.content === next.content &&
                      previous.viewport === next.viewport
                        ? previous
                        : next,
                    );
                    if (hide.current !== undefined) clearTimeout(hide.current);
                    opacity.stopAnimation();
                    opacity.setValue(0.65);
                    hide.current = setTimeout(() => {
                      Animated.timing(opacity, {
                        toValue: 0,
                        duration: 180,
                        useNativeDriver: true,
                        isInteraction: false,
                      }).start();
                    }, 650);
                    onScroll?.(event);
                  },
                },
              )
            : onScroll
        }
      >
        <View style={contentContainerStyle}>{children}</View>
      </Animated.ScrollView>
      {thumb ? (
        <Animated.View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={[
            styles.thumb,
            {
              height: thumb.height,
              opacity,
              transform: [
                {
                  translateY: offset.interpolate({
                    inputRange: [thumb.minimum, thumb.maximum],
                    outputRange: [0, thumb.travel],
                    extrapolate: 'clamp',
                  }),
                },
              ],
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flexGrow: 1, flexShrink: 1, minHeight: 0 },
  scroll: { flex: 1 },
  thumb: {
    position: 'absolute',
    left: edge,
    top: edge,
    width: 3,
    borderRadius: appRadii.full,
    backgroundColor: appColors.secondary,
  },
});
