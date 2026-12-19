import { useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  isOverviewArtifactChoice,
  isOverviewSnapshotMetric,
  type OverviewWidgetChoice,
} from './metricSelection';
import { OverviewWidgetOrder } from './OverviewWidgetReorderGrip';
import { OverviewWidgetLongPressSurface } from './OverviewWidgetLongPressSurface';
import { OverviewWidgetInsertionMarker } from './OverviewWidgetInsertionMarker';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { t } from '../../i18n';
import { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';
import { useOverviewWidgetReorder } from './useOverviewWidgetReorder';
import {
  overviewMetricGridColumnGap,
  resolveOverviewMetricGridLayout,
} from './overviewMetricLayout';
import { placeOverviewWidgets } from './overviewWidgetPlacement';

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
  const measuredHeights = heights.every(
    (height): height is number => height !== undefined,
  )
    ? heights
    : undefined;
  // Finger samples change tile transforms, not the expensive chart tree.
  const tiles = useMemo(
    () => choices.map(choice => renderTile(choice, layout.cardWidth)),
    [choices, renderTile, layout.cardWidth],
  );
  const visual = choices.map((_, index) => index);
  if (reorder.preview)
    visual.splice(
      reorder.preview.slot.slot,
      0,
      visual.splice(reorder.preview.from, 1)[0]!,
    );
  const packed =
    measuredHeights &&
    typeof layout.cardWidth === 'number' &&
    (layout.columns === 2 || reorder.lift)
      ? placeOverviewWidgets(
          measuredHeights,
          visual,
          layout.cardWidth,
          overviewMetricGridColumnGap,
          rowGap,
          layout.columns,
        )
      : undefined;
  return (
    <View
      ref={reorder.grid}
      testID="overview-metric-grid"
      style={[styles.grid, packed && { height: packed.height }]}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      onTouchStart={({ nativeEvent }) => {
        if (nativeEvent.touches.length > 1) reorder.stop();
      }}
    >
      {reorder.preview && packed ? (
        <OverviewWidgetInsertionMarker
          marker={reorder.marker}
          slot={reorder.preview.slot}
          total={choices.length}
        />
      ) : null}
      {choices.map((choice, index) => {
        const moving = reorder.lift?.from === index ? reorder.lift : undefined;
        const supported =
          choices.length > 1 &&
          choices.every(item => !isOverviewArtifactChoice(item)) &&
          !isOverviewArtifactChoice(choice) &&
          isOverviewSnapshotMetric(choice);
        const makeSlots = () =>
          typeof layout.cardWidth === 'number' && measuredHeights
            ? overviewWidgetInsertionSlots(
                measuredHeights.map(height => ({ height })),
                index,
                layout.cardWidth,
                overviewMetricGridColumnGap,
                rowGap,
                layout.columns,
              )
            : [];
        const placement =
          moving?.home ?? packed?.positions[visual.indexOf(index)];
        const content = tiles[index];
        return (
          <View
            key={choice}
            testID={`overview-metric-tile-${choice}`}
            collapsable={false}
            style={[
              styles.tile,
              { width: layout.cardWidth },
              moving && [
                styles.lifted,
                {
                  transform: [
                    { translateX: moving.x },
                    { translateY: moving.y },
                  ],
                },
              ],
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
            {supported ? (
              <OverviewWidgetOrder.Provider
                value={{ choice, index, total: choices.length, reorder }}
              >
                <OverviewWidgetLongPressSurface
                  enabled={!!measuredHeights}
                  testID={`overview-widget-card-gesture-${choice}`}
                  onDrag={sample =>
                    sample.phase === 'begin'
                      ? reorder.begin(index, sample, makeSlots())
                      : reorder.update(index, sample)
                  }
                >
                  {content}
                </OverviewWidgetLongPressSurface>
              </OverviewWidgetOrder.Provider>
            ) : (
              content
            )}
          </View>
        );
      })}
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
  lifted: {
    zIndex: 2,
    borderRadius: appRadii.xl,
    backgroundColor: appColors.surface,
  },
});
