import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { useLaidOutSize } from '../../layout/useLaidOutSize';
import { ChartPlot, type ChartData } from '../../ui/charts';
import { workoutRecordsChartKind } from '../../ui/charts/workoutRecordsChart';
import { isOverviewHeartRate, type OverviewMetric } from './metricSelection';
import { overviewMetricStyles as styles } from './overviewMetricStyles';

/** Uses local calendar bars so daily buckets do not become instants on a timezone-aware line axis. */
export function MeasuredOverviewMetricChart({
  metric,
  data,
  compactDashboard,
}: {
  readonly metric: OverviewMetric;
  readonly data: ChartData;
  readonly compactDashboard: boolean;
}) {
  const [chartWidth, setChartWidth] = useState(0);
  const host = useLaidOutSize(({ width }) => setChartWidth(width));
  return (
    <View
      ref={host}
      style={styles.chart}
      testID={`overview-metric-chart-container-${metric}`}
      onLayout={({ nativeEvent }) => setChartWidth(nativeEvent.layout.width)}
    >
      <ChartPlot
        data={data}
        compact
        hideDetails
        barTooltip
        legendLabelsOnly={metric === 'bloodPressure'}
        height={compactDashboard ? 112 : 176}
        lineAxis="day"
        kind={workoutRecordsChartKind(
          metric,
          isOverviewHeartRate(metric) || metric === 'bloodPressure'
            ? 'range'
            : 'line',
        )}
        testID={`overview-metric-chart-${metric}`}
        title={t('overview.metricChartTitle')}
        width={chartWidth}
      />
    </View>
  );
}
