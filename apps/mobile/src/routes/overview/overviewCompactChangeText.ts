import { t } from '../../i18n';
import { overviewMetricTitle } from './OverviewMetricCard';
import { formatOverviewMetricValue } from './metricFormatting';
import type { OverviewMetricProjection } from './metricProjection';
import {
  overviewBloodPressureMovement,
  overviewBloodPressurePeriodLabel,
} from './overviewBloodPressureChange';

type Comparison = NonNullable<OverviewMetricProjection['comparison']>;

/** Sentence and spoken detail for one Recent Changes row. Blood pressure
 * describes both components from its own pair-based comparison. */
export function overviewCompactChangeText(
  metric: OverviewMetricProjection,
  change: Comparison,
) {
  const title = overviewMetricTitle(metric.metric);
  const value = (amount: number) =>
    formatOverviewMetricValue(metric.metric, amount, metric.unit);
  const pressure = metric.bloodPressure?.comparison;
  const delta = change.recent - change.previous;
  const displayDelta = value(Math.abs(delta));
  const movement = pressure
    ? overviewBloodPressureMovement(pressure)
    : displayDelta === value(0)
      ? t('overview.recentChangesSame')
      : t(
          delta > 0 ? 'overview.recentChangesUp' : 'overview.recentChangesDown',
          { amount: displayDelta },
        );
  const label = t('overview.recentChangesAverageFrom', { metric: title });
  const detail = [
    `${label} ${movement}`,
    t('overview.comparisonPreviousPeriod'),
    `${change.previousDates[0]}–${change.previousDates.at(-1)}`,
    pressure
      ? overviewBloodPressurePeriodLabel(pressure.previous)
      : value(change.previous),
    t('overview.comparisonCoverage', {
      count: change.previousCoverage,
      total: change.previousDates.length,
    }),
    t('overview.comparisonRecentPeriod'),
    `${change.recentDates[0]}–${change.recentDates.at(-1)}`,
    pressure
      ? overviewBloodPressurePeriodLabel(pressure.recent)
      : value(change.recent),
    t('overview.comparisonCoverage', {
      count: change.recentCoverage,
      total: change.recentDates.length,
    }),
  ].join('. ');
  return { label, movement, detail };
}
