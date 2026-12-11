import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { OverviewWidgetChoice } from './metricSelection';
import {
  overviewMetricGridColumnGap,
  resolveOverviewMetricGridLayout,
} from './overviewMetricLayout';
import { packOverviewTiles } from './packOverviewTiles';

const rowGap = 16;
type Size = { width: number; height: number };

/** Keep tiles under one React parent in selection order. Changing the measured
 * placement must not remount a report, reset its controls or restart its read. */
export function OverviewMetricTiles({
  choices,
  renderTile,
  compactDashboard,
}: {
  readonly compactDashboard?: boolean;
  readonly choices: readonly OverviewWidgetChoice[];
  readonly renderTile: (
    choice: OverviewWidgetChoice,
    width: number | '100%',
  ) => ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const [sizes, setSizes] = useState<
    Partial<Record<OverviewWidgetChoice, Size>>
  >({});
  const { fontScale } = useWindowDimensions();
  const layout = resolveOverviewMetricGridLayout(
    width,
    choices.length,
    fontScale,
    compactDashboard,
  );
  const heights = choices.map(choice => {
    const size = sizes[choice];
    // Yoga's reported width can be rounded to a physical pixel.
    return size &&
      typeof layout.cardWidth === 'number' &&
      Math.abs(size.width - layout.cardWidth) < 1
      ? size.height
      : undefined;
  });
  const packed =
    layout.columns === 2 &&
    typeof layout.cardWidth === 'number' &&
    heights.every((height): height is number => height !== undefined)
      ? packOverviewTiles(
          heights,
          layout.cardWidth,
          overviewMetricGridColumnGap,
          rowGap,
        )
      : undefined;

  return (
    <View
      testID="overview-metric-grid"
      style={[styles.grid, packed && { height: packed.height }]}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
    >
      {choices.map((choice, index) => {
        const placement = packed?.positions[index];
        return (
          <View
            key={choice}
            testID={`overview-metric-tile-${choice}`}
            collapsable={false}
            style={[
              styles.tile,
              { width: layout.cardWidth },
              placement && styles.placed,
              placement && { start: placement.x, top: placement.y },
            ]}
            onLayout={({ nativeEvent }) => {
              const { width: observedWidth, height } = nativeEvent.layout;
              // Keep the most recent actual layout even in one column. A
              // later return to the old wide width must not revive measurements
              // from before this compact layout.
              if (!height || !observedWidth) return;
              setSizes(current =>
                current[choice]?.width === observedWidth &&
                current[choice]?.height === height
                  ? current
                  : { ...current, [choice]: { width: observedWidth, height } },
              );
            }}
          >
            {renderTile(choice, layout.cardWidth)}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: overviewMetricGridColumnGap,
    rowGap,
    alignItems: 'flex-start',
  },
  tile: { flexShrink: 0 },
  placed: { position: 'absolute' },
});
