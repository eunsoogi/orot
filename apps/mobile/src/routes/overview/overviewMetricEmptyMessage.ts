import { t } from '../../i18n';
import type { OverviewMetric } from './metricSelection';

/** Empty tiles never show a value. Blood pressure says when records exist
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
