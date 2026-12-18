import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  isOverviewArtifactChoice,
  isOverviewSnapshotMetric,
  type OverviewWidgetChoice,
} from './metricSelection';
import {
  OverviewReorderGrip,
  OverviewWidgetReorderGrip,
} from './OverviewWidgetReorderGrip';
import { AppText } from '../../layout/AppText';
import { NativeGlassBackdrop } from '../../layout/NativeGlassBackdrop';
import { appRadii } from '../../layout/appRadii';
import { t } from '../../i18n';
import { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';
import { useOverviewWidgetReorder } from './useOverviewWidgetReorder';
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
  const { fontScale, height: windowHeight } = useWindowDimensions();
  const reorder = useOverviewWidgetReorder(
    choices,
    width,
    fontScale,
    windowHeight,
  );
  const [sizes, setSizes] = useState<
    Partial<Record<OverviewWidgetChoice, Size>>
  >({});
  const measured = useRef(sizes);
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

  const visual = choices.map((_, index) => index);
  if (reorder.preview)
    visual.splice(
      reorder.preview.slot.slot,
      0,
      visual.splice(reorder.preview.from, 1)[0]!,
    );
  const projected =
    reorder.preview &&
    typeof layout.cardWidth === 'number' &&
    heights.every((height): height is number => height !== undefined)
      ? layout.columns === 2
        ? packOverviewTiles(
            visual.map(index => heights[index]!),
            layout.cardWidth,
            overviewMetricGridColumnGap,
            rowGap,
          )
        : {
            positions: visual.map((_, index) => ({
              x: 0,
              y: visual
                .slice(0, index)
                .reduce((y, item) => y + heights[item]! + rowGap, 0),
            })),
            height:
              heights.reduce((total, height) => total + height, 0) +
              Math.max(0, heights.length - 1) * rowGap,
          }
      : undefined;
  return (
    <View
      ref={reorder.grid}
      testID="overview-metric-grid"
      style={[
        styles.grid,
        (projected ?? packed) && { height: (projected ?? packed)!.height },
      ]}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
    >
      {choices.map((choice, index) => {
        const placement =
          projected?.positions[visual.indexOf(index)] ??
          packed?.positions[index];
        const moving = reorder.preview?.from === index;
        const grip =
          choices.length > 1 &&
          choices.every(item => !isOverviewArtifactChoice(item)) &&
          !isOverviewArtifactChoice(choice) &&
          isOverviewSnapshotMetric(choice);
        const makeSlots = () =>
          typeof layout.cardWidth === 'number' &&
          heights.every((height): height is number => height !== undefined)
            ? overviewWidgetInsertionSlots(
                heights.map(height => ({ height })),
                index,
                layout.cardWidth,
                overviewMetricGridColumnGap,
                rowGap,
                layout.columns,
              )
            : [];
        return (
          <View
            key={choice}
            testID={`overview-metric-tile-${choice}`}
            collapsable={false}
            style={[
              styles.tile,
              { width: layout.cardWidth },
              moving && styles.dragged,
              placement && styles.placed,
              placement && { start: placement.x, top: placement.y },
            ]}
            onLayout={({ nativeEvent }) => {
              const { width: observedWidth, height } = nativeEvent.layout;
              // Keep the most recent actual layout even in one column. A
              // later return to the old wide width must not revive measurements
              // from before this compact layout.
              if (
                measured.current[choice]?.width === observedWidth &&
                measured.current[choice]?.height === height
              )
                return;
              reorder.invalidateGeometry();
              const next = {
                ...measured.current,
                [choice]:
                  height > 0 && observedWidth > 0
                    ? { width: observedWidth, height }
                    : undefined,
              };
              measured.current = next;
              setSizes(next);
            }}
          >
            <OverviewReorderGrip.Provider
              value={
                grip ? (
                  <OverviewWidgetReorderGrip
                    choice={choice}
                    index={index}
                    total={choices.length}
                    reorder={reorder}
                    makeSlots={makeSlots}
                  />
                ) : null
              }
            >
              {renderTile(choice, layout.cardWidth)}
            </OverviewReorderGrip.Provider>
          </View>
        );
      })}
      {reorder.preview && projected ? (
        <View
          ref={reorder.marker}
          collapsable={false}
          accessible
          pointerEvents="none"
          accessibilityLabel={t('overview.metricReorderPosition', {
            position: reorder.preview.slot.slot + 1,
            total: choices.length,
          })}
          testID="overview-widget-insertion-slot"
          style={[
            styles.placeholder,
            {
              start: reorder.preview.slot.x,
              top: reorder.preview.slot.y,
              width: reorder.preview.slot.width,
              height: reorder.preview.slot.height,
            },
          ]}
        >
          {/* The measured slot stays the only drop and accessibility owner. */}
          <NativeGlassBackdrop testID="overview-widget-insertion-material" />
        </View>
      ) : null}
      {reorder.failed ? (
        <AppText accessibilityRole="alert">
          {t('overview.metricSaveError')}
        </AppText>
      ) : null}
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
  dragged: { opacity: 0.2 },
  placeholder: {
    position: 'absolute',
    borderRadius: appRadii.glass,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
});
