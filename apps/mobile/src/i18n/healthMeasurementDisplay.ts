import { formatNumber, t } from './index';
import { formatHealthDuration } from './healthDuration';
import { formatHeartRateBpm, isHeartRateDisplayUnit } from './heartRateDisplay';

/** Compact fractional precision for readings whose unit is styled separately. */
export function formatHealthMeasurementAmount(
  amount: number,
  maximumFractionDigits = 2,
): string {
  const magnitude = Math.abs(amount);
  // Extra precision is needed only where the normal display would say zero.
  // Scientific notation keeps exceptionally tiny nonzero readings compact.
  if (magnitude > 0 && magnitude < 5 * 10 ** (-maximumFractionDigits - 1))
    return magnitude >= 0.0001
      ? formatNumber(amount, { maximumFractionDigits: 4 })
      : formatNumber(amount, {
          notation: 'scientific',
          maximumFractionDigits: 1,
        });
  return formatNumber(amount, { maximumFractionDigits });
}

/** Readings preserve positive fractions; plot ticks still use their own resolution. */
export function formatHealthHeartRateReading(
  amount: number,
  includeUnit = true,
): string {
  if (amount !== 0 && Math.abs(amount) < 1) {
    const number = formatHealthMeasurementAmount(amount);
    return includeUnit ? `${number} BPM` : number;
  }
  return formatHeartRateBpm(amount, includeUnit);
}

/** Reuse ordinary minute rounding without presenting a measured interval as zero. */
export function formatHealthDurationReading(
  metric: string,
  amount: number,
  unit: string,
): string | undefined {
  const duration = formatHealthDuration(metric, amount, unit);
  return duration !== undefined && amount > 0 && Math.round(amount) === 0
    ? formatHealthMeasurementAmount(amount) + t('overview.metricUnit.minutes')
    : duration;
}

/** A human-readable measurement, not a unit conversion or a stored value.
 * Preserve the saved unit unless this exact metric/unit pair has shared copy. */
export function formatHealthMeasurement(
  concept: string,
  amount: number,
  unit: string,
  purpose: 'reading' | 'change' | 'chart-reading' = 'reading',
): string | undefined {
  if (!Number.isFinite(amount)) return;
  if (
    (concept === 'heart_rate' ||
      concept === 'resting_heart_rate' ||
      concept === 'walking_heart_rate_average') &&
    isHeartRateDisplayUnit(unit)
  ) {
    return purpose !== 'change'
      ? formatHealthHeartRateReading(amount)
      : formatHeartRateBpm(amount);
  }
  const metric = concept === 'workout_duration' ? 'workouts' : concept;
  const duration =
    purpose !== 'change'
      ? formatHealthDurationReading(metric, amount, unit)
      : formatHealthDuration(metric, amount, unit);
  if (duration !== undefined)
    return purpose === 'change' && amount > 0 && Math.round(amount) === 0
      ? undefined
      : duration;
  // Selected weight readings retain gram-scale precision while suppressing long floating tails.
  const precision =
    concept === 'body_mass' && purpose === 'chart-reading' ? 3 : 2;
  const number = formatHealthMeasurementAmount(amount, precision);
  if (concept === 'step_count' && unit === 'count')
    return number + t('sourceDisplay.steps');
  // Mass, pressure and other measurements can have clinically meaningful fractions.
  return unit ? `${number} ${unit}` : number;
}
