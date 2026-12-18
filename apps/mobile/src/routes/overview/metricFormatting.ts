import {
  formatHeartRateBpm,
  isHeartRateDisplayUnit,
} from '../../i18n/heartRateDisplay';
import { formatHealthDuration } from '../../i18n/healthDuration';
import {
  formatHealthDurationReading,
  formatHealthHeartRateReading,
  formatHealthMeasurementAmount,
} from '../../i18n/healthMeasurementDisplay';
import { formatNumber, t, type TranslationKey } from '../../i18n';
import { isOverviewHeartRate, type OverviewMetric } from './metricSelection';

type OverviewMetricUnitTranslationKey = Extract<
  TranslationKey,
  'overview.metricUnit.minutes' | 'overview.metricUnit.steps'
>;

// A unit is localized only when the metric and its canonical unit establish its meaning.
const localizedUnitKeys: Partial<
  Record<
    OverviewMetric,
    Readonly<Record<string, OverviewMetricUnitTranslationKey>>
  >
> = {
  sleep: { min: 'overview.metricUnit.minutes' },
  steps: { count: 'overview.metricUnit.steps' },
};

/** Returns the aggregate label associated with the selected metric. */
export function overviewMetricStatistic(metric: OverviewMetric): string {
  return {
    sleep: t('overview.dailySum'),
    heartRate: t('overview.dailyMean'),
    restingHeartRate: t('overview.dailyMean'),
    walkingHeartRate: t('overview.dailyMean'),
    bodyMass: t('overview.dailyLatest'),
    steps: t('overview.dailySum'),
    workouts: t('overview.dailySum'),
    bloodPressure: t('overview.dailyMean'),
  }[metric];
}

/** Formats overview aggregates while preserving the source unit for unsupported pairs. */
export function formatOverviewMetricValue(
  metric: OverviewMetric,
  value: number,
  unit: string,
  purpose: 'reading' | 'change' = 'reading',
): string {
  if (isOverviewHeartRate(metric) && isHeartRateDisplayUnit(unit))
    return purpose === 'reading'
      ? formatHealthHeartRateReading(value)
      : formatHeartRateBpm(value);
  const duration =
    purpose === 'reading'
      ? formatHealthDurationReading(metric, value, unit)
      : formatHealthDuration(metric, value, unit);
  if (duration !== undefined) return duration;
  const unitKeys = localizedUnitKeys[metric];
  // Inherited names such as "constructor" are not registered metric units.
  const unitKey =
    unitKeys && Object.hasOwn(unitKeys, unit) ? unitKeys[unit] : undefined;
  if (!unitKey) {
    const amount =
      purpose === 'reading'
        ? formatHealthMeasurementAmount(value, 1)
        : formatNumber(value, { maximumFractionDigits: 1 });
    return `${amount} ${unit}`;
  }

  const wholeValue = metric === 'sleep' || metric === 'steps';
  const displayedValue = wholeValue ? Math.round(value) : value;
  const maximumFractionDigits = wholeValue ? 0 : 1;
  const amount =
    purpose === 'reading' && value > 0 && displayedValue === 0
      ? formatHealthMeasurementAmount(value)
      : formatNumber(displayedValue, { maximumFractionDigits });
  return amount + t(unitKey);
}
