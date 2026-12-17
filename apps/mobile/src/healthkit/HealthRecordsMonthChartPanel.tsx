import { executeHealthMetricRead } from './executeHealthMetricRead';
import {
  createHealthMetricReadOwner,
  type HealthMetricReadState,
  retireHealthMetricRead,
} from './healthMetricReadOwner';
import {
  isAppleDerivedHeartRateCategory,
  type HealthObservationMonthChart,
  type HealthObservationMonthChartLoader,
  type HealthObservationMonthWindow,
} from '@orot/storage';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { ChartPlot } from '../ui/charts';
import {
  canAffectHealthMetric,
  observeHealthMetricSources,
} from './observeHealthMetricSources';
import { healthRecordCategoryTitle } from './healthRecordsLibraryModel';
import { buildHealthRecordsMonthChart } from './healthRecordsMonthChart';

export type HealthRecordsMonthChartInput = {
  readonly load: HealthObservationMonthChartLoader;
  readonly window: HealthObservationMonthWindow;
  readonly refreshRevision?: number;
};
type Category = Parameters<HealthObservationMonthChartLoader>[0];
type Result = {
  key: string;
  state: HealthMetricReadState<HealthObservationMonthChart>;
};

export function HealthRecordsMonthChartPanel({
  category,
  load,
  window,
  refreshRevision = 0,
}: HealthRecordsMonthChartInput & { category: Category }) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [result, setResult] = useState<Result>();
  const { fromInclusive, toInclusive } = window;
  const key = JSON.stringify([category, fromInclusive, toInclusive]);
  useEffect(() => {
    const owner = createHealthMetricReadOwner();
    const reload = () => {
      const { controller, current } = owner.begin();
      setResult(previous =>
        previous?.key === key && previous.state.status === 'ready'
          ? {
              key,
              state: { status: 'refreshing', value: previous.state.value },
            }
          : previous,
      );
      executeHealthMetricRead(controller, () =>
        load(category, { fromInclusive, toInclusive }),
      )
        .then(projection => {
          if (current() && projection !== undefined)
            setResult({ key, state: { status: 'ready', value: projection } });
        })
        .catch(() => {
          if (current())
            setResult(previous => ({
              key,
              state:
                previous?.key === key
                  ? retireHealthMetricRead(previous.state, true)
                  : { status: 'unavailable' },
            }));
        });
    };
    const invalidate = () => {
      setResult(undefined);
      reload();
    };
    reload();
    const stopSource = observeHealthMetricSources({
      clear: invalidate,
      remove: ids => {
        if (canAffectHealthMetric(ids, category)) invalidate();
      },
    });
    return () => {
      owner.dispose();
      stopSource();
    };
  }, [category, load, key, fromInclusive, toInclusive, refreshRevision]);
  const active = result?.key === key ? result.state : undefined;
  const { data, kind } = buildHealthRecordsMonthChart(
    category,
    window,
    active?.status === 'ready' || active?.status === 'refreshing'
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
    </View>
  );
}
