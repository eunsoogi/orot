import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  StyleSheet,
  useWindowDimensions,
  View,
  type HostInstance,
} from 'react-native';
import {
  isOverviewArtifactChoice,
  isOverviewSnapshotMetric,
  type OverviewWidgetChoice,
} from './metricSelection';
import { OverviewWidgetOrder } from './OverviewWidgetReorderGrip';
import { OverviewWidgetLongPressSurface } from './OverviewWidgetLongPressSurface';
import { OverviewWidgetInsertionMarker } from './OverviewWidgetInsertionMarker';
import { AppText } from '../../layout/AppText';
import {
  overviewWidgetLiftPaint,
  overviewWidgetLiftSurfaceId,
} from './overviewWidgetLift';
import { useLaidOutSize } from '../../layout/useLaidOutSize';
import { useMeasuredTileHeights } from '../../layout/useMeasuredTileHeights';
import { t } from '../../i18n';
import { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';
import { useOverviewWidgetReorder } from './useOverviewWidgetReorder';
import {
  overviewMetricGridColumnGap,
  resolveOverviewMetricGridLayout,
} from './overviewMetricLayout';
import { placeOverviewWidgets } from './overviewWidgetPlacement';

const rowGap = 16;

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
  const layout = resolveOverviewMetricGridLayout(
    width,
    choices.length,
    fontScale,
    compactDashboard,
  );
  const { heightOf, record } = useMeasuredTileHeights(layout.cardWidth);
  useLaidOutSize(size => setWidth(size.width), reorder.grid);
  const hosts = useRef(new Map<OverviewWidgetChoice, HostInstance>());
  // The heights of the first display place the tiles before it is drawn.
  useLayoutEffect(() => {
    if (reorder.lift) return;
    for (const [choice, host] of hosts.current)
      host.measure((_x, _y, tileWidth, height) => {
        if (tileWidth > 0 && height > 0)
          record(choice, { width: tileWidth, height });
      });
  });
  const heights = choices.map(choice => heightOf(choice));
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
            ref={host => {
              if (host) hosts.current.set(choice, host);
              else hosts.current.delete(choice);
            }}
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
              if (record(choice, nativeEvent.layout))
                reorder.invalidateGeometry();
            }}
          >
            {moving ? (
              <View
                testID={overviewWidgetLiftSurfaceId(choice)}
                pointerEvents="none"
                accessible={false}
                accessibilityElementsHidden
                style={styles.liftedSurface}
              />
            ) : null}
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
  lifted: { zIndex: 2 },
  // Paint beyond the measured tile without altering the gesture, content or slot.
  liftedSurface: {
    position: 'absolute',
    start: -overviewWidgetLiftPaint.outset,
    end: -overviewWidgetLiftPaint.outset,
    top: -overviewWidgetLiftPaint.outset,
    bottom: -overviewWidgetLiftPaint.outset,
    borderRadius: overviewWidgetLiftPaint.borderRadius,
    backgroundColor: overviewWidgetLiftPaint.backgroundColor,
  },
});
