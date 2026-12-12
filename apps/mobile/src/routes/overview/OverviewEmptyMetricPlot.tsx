import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';
import { AppText as Text } from '../../layout/AppText';
import { appColors, useResolvedAppColors } from '../../layout/appColors';
import { appFontSizes } from '../../layout/appTypography';
import { appSpacing } from '../../layout/appSpacing';
import { OverviewPressureLegend } from '../../ui/charts/OverviewPressureLegend';
import { formatChartTick } from '../../ui/charts/format';
import type { OverviewMetric } from './metricSelection';

function dateLabels(dates: readonly string[] | undefined) {
  if (dates?.length) {
    return [
      ...new Set([
        dates[0]!,
        dates[Math.floor(dates.length / 2)]!,
        dates.at(-1)!,
      ]),
    ].map(date => formatChartTick(date, 'day'));
  }
  const now = new Date();
  return [6, 3, 0].map(offset => {
    const date = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - offset,
      12,
    );
    return `${date.getMonth() + 1}/${date.getDate()}`;
  });
}

/** Real calendar and neutral guides, with no observation or hit target. */
export function OverviewEmptyMetricPlot({
  metric,
  dates,
  children,
}: {
  readonly metric: OverviewMetric;
  readonly dates?: readonly string[];
  readonly children: ReactNode;
}) {
  const { border } = useResolvedAppColors();
  const sleep = metric === 'sleep';
  const pressure = metric === 'bloodPressure';
  return (
    <View testID={`overview-metric-empty-plot-${metric}`}>
      <View style={styles.plot}>
        <Svg
          width="100%"
          height="100%"
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
          accessibilityElementsHidden
        >
          {[15, 40, 65, 90].map((percent, index) => (
            <Line
              key={percent}
              x1={0}
              x2="100%"
              y1={`${percent}%`}
              y2={`${percent}%`}
              stroke={border}
              strokeWidth={1}
              strokeDasharray={!sleep && index < 3 ? [2, 3] : undefined}
            />
          ))}
        </Svg>
        <View style={styles.note}>{children}</View>
      </View>
      {!sleep ? (
        <View
          style={styles.ticks}
          testID={`overview-metric-empty-axis-${metric}`}
        >
          {dateLabels(dates).map(label => (
            <Text key={label} style={styles.tick}>
              {label}
            </Text>
          ))}
        </View>
      ) : null}
      {pressure ? <OverviewPressureLegend /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  plot: { minHeight: 92, justifyContent: 'center', alignItems: 'center' },
  note: {
    backgroundColor: appColors.background,
    paddingHorizontal: appSpacing.sm,
    maxWidth: '100%',
  },
  ticks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: appSpacing.xs,
  },
  tick: { fontSize: appFontSizes.caption, color: appColors.secondary },
});
