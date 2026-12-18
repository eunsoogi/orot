import { formatNumber, t } from './index';
import { formatHealthDuration } from './healthDuration';
import { formatHeartRateBpm, isHeartRateDisplayUnit } from './heartRateDisplay';

/** Compact fractional precision for readings whose unit is styled separately. */
export function formatHealthMeasurementAmount(amount: number): string {
  const magnitude = Math.abs(amount);
  // Extra precision is needed only where the normal display would say zero.
  // Scientific notation keeps exceptionally tiny nonzero readings compact.
  if (magnitude > 0 && magnitude < 0.005)
    return magnitude >= 0.0001
      ? formatNumber(amount, { maximumFractionDigits: 4 })
      : formatNumber(amount, {
          notation: 'scientific',
          maximumFractionDigits: 1,
        });
  return formatNumber(amount, { maximumFractionDigits: 2 });
}

/** A human-readable measurement, not a unit conversion or a stored value.
 * Preserve the saved unit unless this exact metric/unit pair has shared copy. */
export function formatHealthMeasurement(
  concept: string,
  amount: number,
  unit: string,
  purpose: 'reading' | 'change' = 'reading',
): string | undefined {
  if (!Number.isFinite(amount)) return;
  if (
    (concept === 'heart_rate' ||
      concept === 'resting_heart_rate' ||
      concept === 'walking_heart_rate_average') &&
    isHeartRateDisplayUnit(unit)
  ) {
    // A reading must not conflate a nonzero sample with a real zero.
    if (purpose === 'reading' && amount !== 0 && Math.abs(amount) < 1)
      return `${formatHealthMeasurementAmount(amount)} BPM`;
    return formatHeartRateBpm(amount);
  }
  const metric = concept === 'workout_duration' ? 'workouts' : concept;
  const duration = formatHealthDuration(metric, amount, unit);
  if (duration !== undefined) {
    // A short measured interval is not zero. Keep whole minutes/hours
    // everywhere above this boundary and omit subprecision comparisons.
    if (amount > 0 && Math.round(amount) === 0)
      return purpose === 'change'
        ? undefined
        : formatHealthMeasurementAmount(amount) +
            t('overview.metricUnit.minutes');
    return duration;
  }
  const number = formatHealthMeasurementAmount(amount);
  if (concept === 'step_count' && unit === 'count')
    return number + t('sourceDisplay.steps');
  // Mass, pressure and other measurements can have clinically meaningful fractions.
  return unit ? `${number} ${unit}` : number;
}
