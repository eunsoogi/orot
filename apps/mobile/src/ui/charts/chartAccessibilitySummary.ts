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
  const state =
    data.coverage.status === 'partial'
      ? undefined
      : t(`chart.state.${data.coverage.status}`);
  const pressureDays = bloodPressureChartDays(data);
  if (pressureDays)
    return [title, state, ...pressureDays.map(day => day.label)]
      .filter(Boolean)
      .join('. ');
  return [
    title,
    state,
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
          t('chart.source', { source: point.source }),
        ]
          .filter(Boolean)
          .join('. '),
      ),
    ),
  ]
    .filter(Boolean)
    .join('. ');
}
