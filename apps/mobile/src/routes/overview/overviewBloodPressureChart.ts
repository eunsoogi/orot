import { t } from '../../i18n';
import type { ChartData, ChartPoint, ChartStatus } from '../../ui/charts';
import type {
  OverviewBloodPressureDay,
  OverviewBloodPressureDetail,
} from './overviewBloodPressure';
import type { OverviewMetricProjection } from './metricProjection';

/** Two day-aligned series from the same admitted pairs. Days without a pair
 * stay empty; the renderer may only bridge between two measured days. */
export function overviewBloodPressureChartData(
  metric: OverviewMetricProjection & {
    readonly bloodPressure: OverviewBloodPressureDetail;
  },
  status?: ChartStatus,
): ChartData {
  const shown = new Set(metric.days.map(day => day.date));
  const days = metric.bloodPressure.days.filter(day => shown.has(day.date));
  const points = (component: 'systolic' | 'diastolic') =>
    days.map((day: OverviewBloodPressureDay): ChartPoint => {
      const value = day[component];
      return {
        x: day.date,
        value: value?.mean ?? null,
        source: t('overview.metricChartSource'),
        ...(value
          ? {
              range: {
                minimum: value.minimum,
                maximum: value.maximum,
                samples: day.samples,
              },
            }
          : {}),
        ...(day.partial ? { partial: true } : {}),
      };
    });
  const recorded = days.filter(day => day.samples > 0).length;
  return {
    metric: 'bloodPressure',
    presentation: 'paired-blood-pressure-overview',
    coverage: {
      requested: t('overview.metricChartWindow'),
      displayed: t('overview.metricChartCoverage', {
        recorded,
        total: days.length,
      }),
      status:
        status ??
        (recorded === 0
          ? 'empty'
          : recorded < days.length || days.some(day => day.partial)
            ? 'partial'
            : 'ready'),
    },
    series: [
      {
        id: 'systolic',
        label: t('healthkit.bloodPressure.component.systolic'),
        unit: 'mmHg',
        style: 'primary',
        points: points('systolic'),
      },
      {
        id: 'diastolic',
        label: t('healthkit.bloodPressure.component.diastolic'),
        unit: 'mmHg',
        style: 'secondary',
        points: points('diastolic'),
      },
    ],
  };
}
