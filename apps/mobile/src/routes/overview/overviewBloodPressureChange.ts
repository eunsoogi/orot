import { t } from '../../i18n';
import {
  bloodPressureChange,
  type OverviewBloodPressureComparison,
  type OverviewBloodPressurePeriod,
} from './overviewBloodPressureComparison';
import { overviewBloodPressureReadingLabel } from './OverviewBloodPressureReading';

/** The movement in the one-line summary. Systolic is always first; only
 * "higher", "lower" and "about the same" with mmHg, never an evaluation. */
export function overviewBloodPressureMovement(
  comparison: OverviewBloodPressureComparison,
  formatAmount: (amount: string) => string = String,
): string {
  const { systolic, diastolic } = bloodPressureChange(comparison);
  const s = Math.sign(systolic);
  const d = Math.sign(diastolic);
  if (!s && !d) return t('overview.recentChangesSame');
  // Same-direction changes share a trailing unit. Otherwise each stated
  // amount carries its own unit inside the formatter's evidence span.
  const withUnit = (value: number) =>
    t('healthPatterns.unit.pressure', { value: Math.abs(value) });
  const amounts = {
    systolic: formatAmount(
      s === d ? String(Math.abs(systolic)) : withUnit(systolic),
    ),
    diastolic: formatAmount(withUnit(diastolic)),
  };
  if (s === d)
    return t(
      s > 0
        ? 'overview.bloodPressure.changeBothUp'
        : 'overview.bloodPressure.changeBothDown',
      amounts,
    );
  if (s && d)
    return t(
      s > 0
        ? 'overview.bloodPressure.changeUpDown'
        : 'overview.bloodPressure.changeDownUp',
      amounts,
    );
  if (s)
    return t(
      s > 0
        ? 'overview.bloodPressure.changeSystolicUp'
        : 'overview.bloodPressure.changeSystolicDown',
      amounts,
    );
  return t(
    d > 0
      ? 'overview.bloodPressure.changeDiastolicUp'
      : 'overview.bloodPressure.changeDiastolicDown',
    amounts,
  );
}

/** Visible pair for a period, e.g. 128/82 mmHg (word joiners keep one line). */
export function overviewBloodPressurePeriodValue(
  period: OverviewBloodPressurePeriod,
): string {
  return `${Math.round(period.systolic)}⁠/⁠${Math.round(period.diastolic)} mmHg`;
}

/** Spoken period value: "수축기 128, 이완기 82 mmHg". */
export function overviewBloodPressurePeriodLabel(
  period: OverviewBloodPressurePeriod,
): string {
  return overviewBloodPressureReadingLabel(period);
}

/** Recent Changes note when values exist but no comparison is shown. */
export function overviewBloodPressureSkippedNote(
  skipped: 'devices' | 'unavailable',
): string {
  return t(
    skipped === 'devices'
      ? 'overview.bloodPressure.compareDevices'
      : 'overview.bloodPressure.compareUnavailable',
  );
}
