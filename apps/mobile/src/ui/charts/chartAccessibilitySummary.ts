import { t } from '../../i18n';
import { formatChartPosition, formatChartPointValue } from './format';
import { bloodPressureChartDays } from './chartBloodPressureDays';
import type { ChartData } from './types';

/** Keeps chart-only cards readable without introducing a hidden details action or mutating records. */
export function chartAccessibilitySummary(
  data: ChartData | undefined,
  axis: 'time' | 'day',
  title: string,
): string {
  if (!data) return title;
  const pressureDays = bloodPressureChartDays(data);
  if (pressureDays)
    return [
      title,
      t(`chart.state.${data.coverage.status}`),
      ...pressureDays.map(day => day.label),
    ].join('. ');
  return [
    title,
    t(`chart.state.${data.coverage.status}`),
    ...data.series.flatMap(series =>
      series.points.map(point =>
        [
          formatChartPosition(point.x, axis),
          series.label,
          formatChartPointValue(
            data.metric,
            point,
            series.unit,
            data.presentation,
          ),
          point.partial ? t('chart.partialValue') : '',
          t('chart.source', { source: point.source }),
        ]
          .filter(Boolean)
          .join('. '),
      ),
    ),
  ].join('. ');
}
