import { HealthMetricRetryButton } from './HealthMetricRetryButton';
import { useHealthRecordsMonthRead } from './useHealthRecordsMonthRead';
import type { HealthMonthChartLoader } from './ownedHealthMonthChart';
import {
  isAppleDerivedHeartRateCategory,
  type HealthObservationMonthChartLoader,
  type HealthObservationMonthWindow,
} from '@orot/storage';
import { useState } from 'react';
import { View } from 'react-native';
import { ChartPlot } from '../ui/charts';
import { healthRecordCategoryTitle } from './healthRecordsLibraryModel';
import { buildHealthRecordsMonthChart } from './healthRecordsMonthChart';

export type HealthRecordsMonthChartInput = {
  readonly load: HealthMonthChartLoader;
  readonly window: HealthObservationMonthWindow;
  readonly refreshRevision?: number;
};
type Category = Parameters<HealthObservationMonthChartLoader>[0];
export function HealthRecordsMonthChartPanel({
  category,
  load,
  window,
  refreshRevision = 0,
}: HealthRecordsMonthChartInput & { category: Category }) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const active = useHealthRecordsMonthRead(
    category,
    load,
    window,
    refreshRevision,
  );
  const { data, kind } = buildHealthRecordsMonthChart(
    category,
    window,
    active?.status === 'ready' ||
      active?.status === 'refreshing' ||
      active?.status === 'refresh-failed'
      ? active.value
      : undefined,
    active?.status === 'unavailable',
  );
  const dailyLine =
    category === 'steps' || isAppleDerivedHeartRateCategory(category);
  const usesDailyTooltip = dailyLine || kind !== 'line';
  return (
    <View
      onLayout={event => setMeasuredWidth(event.nativeEvent.layout.width)}
      testID="health-record-month-chart"
    >
      <ChartPlot
        data={data}
        compact
        width={measuredWidth}
        height={200}
        hideDetails={usesDailyTooltip}
        barTooltip={usesDailyTooltip}
        lineAxis={dailyLine ? 'day' : 'time'}
        kind={kind}
        rangeAxis="day"
        title={healthRecordCategoryTitle(category)}
        hideSeriesLegend={category === 'steps' || category === 'workouts'}
        legendLabelsOnly={data.metric === 'heartRate'}
        testID={'health-record-chart-values-' + category}
        selectedPointTestID={'health-record-chart-' + category}
      />
      <HealthMetricRetryButton
        state={active}
        testID={'health-record-chart-retry-' + category}
      />
    </View>
  );
}
