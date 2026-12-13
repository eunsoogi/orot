import { useState, type ReactElement } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { resolveAdaptiveColumns } from '../layout/adaptiveColumnsPlan';
import { appSpacing } from '../layout/appSpacing';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import { useNavigationOcclusion } from '../navigation/useNavigationContentInset';
import { dietMealCardMaximumWidth as maximumCardWidth } from './mealCardStyles';

const minimumCardWidth = 280;
const gap = appSpacing.lg;

/** Reflows the same keyed cards in reading order, within one usable body region. */
export function DietMealGrid({ children }: { children: ReactElement[] }) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const geometry = useNavigationGeometry();
  const { systemInsets, viewportInsets } = useNavigationOcclusion();
  const frame = useNavigationContentFrame()?.availableContentFrame;
  const leadingEdge = Math.max(systemInsets.left, viewportInsets.left);
  const trailingEdge = Math.max(systemInsets.right, viewportInsets.right);
  // A fold or rotation may change the shell frame before the list reports layout again.
  const laneWidth = Math.min(
    windowWidth - leadingEdge - trailingEdge,
    frame?.width ?? windowWidth,
  );
  // This grid is a direct child of the inset Diet home body.
  const x =
    (frame?.x ?? (geometry?.windowBounds.x ?? 0) + leadingEdge) +
    pageHeadingHorizontalInset;
  const bodyWidth = Math.max(
    0,
    Math.min(measuredWidth, laneWidth - 2 * pageHeadingHorizontalInset),
  );
  const region =
    bodyWidth > 0
      ? resolveAdaptiveColumns({
          windowWidth,
          fontScale,
          systemInsets,
          viewportInsets,
          measuredBounds: { x, width: bodyWidth },
          safeAreaFrame: geometry?.safeAreaFrame,
          usableRegions: geometry?.usableRegions,
          hasSecondary: false,
        })
      : null;
  const width = region?.primaryWidth ?? 0;
  const columns =
    children.length > 1 &&
    fontScale < 2 &&
    width >= 2 * minimumCardWidth * Math.max(1, fontScale) + gap
      ? 2
      : 1;
  const cardWidth = width
    ? Math.min(maximumCardWidth, (width - gap * (columns - 1)) / columns)
    : undefined;

  return (
    <View
      onLayout={({ nativeEvent }) => setMeasuredWidth(nativeEvent.layout.width)}
      testID="diet-meals"
    >
      <View
        style={[
          styles.grid,
          region && {
            width: Math.min(
              width,
              columns * maximumCardWidth + (columns - 1) * gap,
            ),
            marginLeft: region.leadingInset,
          },
        ]}
        testID="diet-meals-grid"
      >
        {children.map(card => (
          <View
            key={card.key}
            style={[
              styles.card,
              cardWidth !== undefined && { width: cardWidth },
            ]}
            testID="diet-meal-grid-cell"
          >
            {card}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap },
  card: { width: '100%', maxWidth: maximumCardWidth, minWidth: 0 },
});
