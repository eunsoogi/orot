import { t } from '../../i18n';
import type { OverviewMetric } from './metricSelection';
import type { OverviewMetricStatusState } from './OverviewMetricStatus';
import type { useOverviewMetrics } from './useOverviewMetrics';

/** Empty tiles never invent a value. Blood pressure says when records exist
 * but none is a complete pair, without counting what was left out. */
export function overviewMetricEmptyMessage(
  metric: OverviewMetric,
  quantityTruncated: boolean,
  bloodPressureEmpty?: 'unpaired' | 'truncated',
) {
  if (metric === 'bloodPressure' && bloodPressureEmpty === 'truncated')
    return t('overview.metricTruncated');
  if (metric === 'bloodPressure' && bloodPressureEmpty === 'unpaired')
    return t('overview.bloodPressure.emptyUnpaired');
  return metric !== 'sleep' && quantityTruncated
    ? t('overview.metricTruncated')
    : t('overview.metricWindowEmpty');
}

type OverviewMetricsRead = Pick<
  ReturnType<typeof useOverviewMetrics>,
  'state' | 'stepsStatus' | 'quantityTruncated' | 'bloodPressureEmpty'
>;

/** Picks the one sentence a metric card without a value shows. A stale
 * snapshot that had no value for this metric is still a settled empty read;
 * the section notice already says the snapshot is old. */
export function overviewMetricPlaceholderStatus(
  metric: OverviewMetric,
  data: OverviewMetricsRead,
): {
  readonly state: OverviewMetricStatusState;
  readonly message: string;
  readonly showMissingReading?: boolean;
} {
  const steps = metric === 'steps' ? data.stepsStatus : undefined;
  // A deferred Steps read owns its card; otherwise the section read does.
  const read =
    steps === 'pending'
      ? 'loading'
      : steps === 'unavailable'
        ? 'failed'
        : steps === 'partial-empty'
          ? 'partial-empty'
          : data.state;
  if (read === 'loading')
    return { state: 'loading', message: t('chart.state.loading') };
  if (read === 'failed')
    return { state: 'error', message: t('chart.state.error') };
  if (read === 'partial-empty')
    return { state: 'settled', message: t('overview.metricStepsUnassigned') };
  return {
    state: 'settled',
    showMissingReading:
      (metric === 'sleep' || !data.quantityTruncated) &&
      (metric !== 'bloodPressure' || data.bloodPressureEmpty === undefined),
    message: overviewMetricEmptyMessage(
      metric,
      data.quantityTruncated,
      data.bloodPressureEmpty,
    ),
  };
}
