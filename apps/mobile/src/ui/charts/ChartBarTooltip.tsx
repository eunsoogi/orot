import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { View } from 'react-native';
import { useChartPointerPressAllowed } from './chartPointerPressAllowed';
import { useChartTooltip } from './ChartTooltipHost';
import { t } from '../../i18n';
import { ChartRenderer } from './ChartRenderer';
import { chartAccessibilitySummary } from './chartAccessibilitySummary';
import { formatChartPointValue } from './format';
import { bloodPressureChartDays } from './chartBloodPressureDays';
import type { ChartData } from './types';

type Props = {
  data: ChartData;
  width: number;
  height: number;
  title: string;
  testID?: string;
  kind?: 'bar' | 'range' | 'line';
  includeSelectedSource?: boolean;
};

/** A selected measured mark publishes its point to the route's unclipped tooltip host. */
export function ChartBarTooltip({
  data,
  width,
  height,
  title,
  testID,
  kind = 'bar',
  includeSelectedSource = false,
}: Props) {
  const allowPointerPress = useChartPointerPressAllowed();
  const tooltip = useChartTooltip();
  const source = useRef<ComponentRef<typeof View>>(null);
  const owner = useRef(Symbol()).current;
  const touchedIndex = useRef(-1);
  const marked = useRef(false);
  const [markEpoch, setMarkEpoch] = useState(0);
  const measuredOnly =
    (data.metric === 'workouts' && kind === 'bar') ||
    data.presentation === 'paired-blood-pressure-overview';
  const selectable = measuredOnly
    ? {
        ...data,
        series: data.series.map(series => ({
          ...series,
          points: series.points.filter(point => point.value !== null),
        })),
      }
    : data;
  // Blood pressure selects a day, not one component of it.
  const pressureDays =
    kind === 'range' ? bloodPressureChartDays(selectable) : undefined;
  const entries = (
    pressureDays ??
    selectable.series.flatMap(series =>
      series.points
        .filter(point => kind !== 'line' || point.value !== null)
        .map(point => ({ series, point, label: undefined })),
    )
  )
    .slice()
    .sort((a, b) => a.point.x.localeCompare(b.point.x));
  const [selected, setSelected] = useState<number | null>(null);
  const entry = selected === null ? undefined : entries[selected];
  function describe(item: (typeof entries)[number]) {
    if (item.label) return item.label;
    return [
      item.point.x,
      item.series.label,
      formatChartPointValue(
        data.metric,
        item.point,
        item.series.unit,
        data.presentation,
      ),
      // Monthly records use the category as the series title, not the source.
      includeSelectedSource &&
      item.point.source !== item.series.label &&
      item.point.source
        ? t('chart.source', { source: item.point.source })
        : '',
    ]
      .filter(Boolean)
      .join(', ');
  }
  useLayoutEffect(() => () => tooltip?.close(owner), [owner, tooltip]);
  // A new width moves every mark, so it ends a selection. The chart itself stays mounted;
  // only a mark that the chart library still highlights needs a new plot.
  const laidOutWidth = useRef(width);
  useLayoutEffect(() => {
    if (laidOutWidth.current === width) return;
    laidOutWidth.current = width;
    touchedIndex.current = -1;
    setSelected(null);
    tooltip?.close(owner);
    if (marked.current) setMarkEpoch(epoch => epoch + 1);
    marked.current = false;
  }, [width, owner, tooltip]);
  const move = (direction: number) => {
    tooltip?.close(owner);
    touchedIndex.current = -1;
    // VoiceOver walks the entries allowed for this presentation (including measured zero).
    setSelected(current =>
      Math.max(
        0,
        Math.min(
          entries.length - 1,
          current === null
            ? direction > 0
              ? 0
              : entries.length - 1
            : current + direction,
        ),
      ),
    );
  };
  return (
    <View
      ref={source}
      collapsable={false}
      testID={testID ? `${testID}-anchor` : undefined}
    >
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={
          entry
            ? describe(entry)
            : chartAccessibilitySummary(
                data.presentation === 'paired-blood-pressure-overview'
                  ? data
                  : selectable,
                'day',
                title,
              )
        }
        accessibilityHint={t('chart.pointSelectionHint')}
        accessibilityActions={[
          { name: 'increment', label: t('chart.nextPoint') },
          { name: 'decrement', label: t('chart.previousPoint') },
        ]}
        onAccessibilityAction={event => {
          if (event.nativeEvent.actionName === 'increment') move(1);
          if (event.nativeEvent.actionName === 'decrement') move(-1);
        }}
        testID={testID}
      >
        <ChartRenderer
          key={markEpoch}
          data={data}
          width={width}
          height={height}
          kind={kind}
          lineAxis="day"
          onBarSelect={selection => {
            if (!allowPointerPress()) return;
            marked.current = true;
            const index = selection
              ? entries.findIndex(
                  item =>
                    (pressureDays || item.series.id === selection.seriesId) &&
                    item.point.x === selection.x,
                )
              : -1;
            // SVG range glyphs do not emit Chart Kit's deselect callback.
            if (
              kind === 'range' &&
              index >= 0 &&
              touchedIndex.current === index &&
              tooltip?.owns(owner)
            ) {
              touchedIndex.current = -1;
              setSelected(null);
              tooltip.close(owner);
              return;
            }
            touchedIndex.current = index;
            setSelected(index < 0 ? null : index);
            const picked = entries[index];
            if (selection && picked && source.current) {
              tooltip?.show({
                owner,
                source: source.current,
                point: selection.position,
                text: describe(picked),
                testID: testID ? `${testID}-tooltip` : undefined,
              });
            } else tooltip?.close(owner);
          }}
        />
      </View>
    </View>
  );
}
