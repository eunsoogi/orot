import { formatDate, t } from '../../i18n';
import { formatHealthMeasurementAmount } from '../../i18n/healthMeasurementDisplay';
import type { ChartData, ChartPoint, ChartSeries } from './types';

/** One selectable and spoken item per day for a two-series blood-pressure
 * chart: both components of that day together, rounded to whole mmHg. */
export function bloodPressureChartDays(
  data: ChartData | undefined,
):
  | readonly { series: ChartSeries; point: ChartPoint; label: string }[]
  | undefined {
  if (data?.metric !== 'bloodPressure') return undefined;
  const systolic = data.series.find(series => series.style === 'primary');
  const diastolic = data.series.find(series => series.style === 'secondary');
  // Only day buckets that carry their own sample counts (Home's range chart).
  if (
    !systolic ||
    !diastolic ||
    [...systolic.points, ...diastolic.points].some(
      item => item.value !== null && !item.range,
    ) ||
    [...systolic.points, ...diastolic.points].some(
      item => !/^\d{4}-\d{2}-\d{2}$/.test(item.x),
    )
  )
    return undefined;
  const dates = [
    ...new Set([...systolic.points, ...diastolic.points].map(item => item.x)),
  ].sort();
  return dates.map(x => {
    const high = systolic.points.find(item => item.x === x);
    const low = diastolic.points.find(item => item.x === x);
    const [year, month, day] = x.split('-').map(Number);
    const date = formatDate(new Date(year!, month! - 1, day!), {
      month: 'long',
      day: 'numeric',
    });
    const point = high ?? low!;
    const round = (value: number | undefined) =>
      formatHealthMeasurementAmount(value ?? NaN, 0);
    const label =
      high?.value == null || low?.value == null
        ? t('chart.bloodPressure.missing', { date })
        : (high.range?.samples ?? 1) > 1
          ? t('chart.bloodPressure.dayRange', {
              date,
              systolic: round(high.value),
              systolicMinimum: round(high.range?.minimum),
              systolicMaximum: round(high.range?.maximum),
              diastolic: round(low.value),
              diastolicMinimum: round(low.range?.minimum),
              diastolicMaximum: round(low.range?.maximum),
              count: high.range!.samples,
            })
          : t('chart.bloodPressure.day', {
              date,
              systolic: round(high.value),
              diastolic: round(low.value),
              count: 1,
            });
    return {
      series: systolic,
      point,
      label,
    };
  });
}
