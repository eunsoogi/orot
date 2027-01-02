import { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { HealthDecoration, decorationFill } from './HealthDecoration';
import { appColors, useResolvedAppColors } from './appColors';

/** Shared edge scrim; a sibling decoration never changes the native Glass ancestor alpha. */
export function ConversationEdgeGradient({
  edge,
  testID,
  fadeOverlap = 0,
}: {
  readonly edge: 'top' | 'bottom';
  readonly testID: string;
  /** Stay within the scroll content gutter; opaque accessibility fallbacks never overlap content. */
  readonly fadeOverlap?: number;
}) {
  // Preserve the resolved appearance while the native decoration redraws on bounds change.
  const background = useResolvedAppColors().background;
  const [opaque, setOpaque] = useState(true);
  const [size, setSize] = useState<{ width: number; height: number }>();
  useEffect(() => {
    let current = true;
    let notified = false;
    const subscription = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      value => {
        notified = true;
        setOpaque(value);
      },
    );
    AccessibilityInfo.isReduceTransparencyEnabled()
      .then(value => {
        if (current && !notified) setOpaque(value);
      })
      .catch(() => {});
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  const top = opaque || fadeOverlap === 0 ? 0 : -fadeOverlap;
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { top }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        if (!Number.isFinite(width) || !Number.isFinite(height)) return;
        if (width < 0 || height < 0) return;
        setSize(previous =>
          previous?.width === width && previous.height === height
            ? previous
            : { width, height },
        );
      }}
    >
      {opaque ? (
        <View
          testID={`${testID}-opaque`}
          style={[StyleSheet.absoluteFill, styles.opaque]}
        />
      ) : (
        <HealthDecoration
          testID={`${testID}-fade`}
          decoration={{
            kind: 'conversationFade',
            color: background,
            edge,
            stops: [0.98, 0.78, 0.6],
          }}
          style={[decorationFill, size]}
        />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  opaque: { backgroundColor: appColors.background },
});
