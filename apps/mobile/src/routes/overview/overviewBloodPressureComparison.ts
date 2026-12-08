import type { OverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import type { OverviewBloodPressureDay } from './overviewBloodPressure';

export interface OverviewBloodPressurePeriod {
  /** Mean of the recorded days' means; many readings on one day do not dominate. */
  readonly systolic: number;
  readonly diastolic: number;
  /** Days with at least one admitted pair; one count serves both components. */
  readonly recordedDays: number;
  readonly dates: readonly string[];
}
export interface OverviewBloodPressureComparison {
  readonly previous: OverviewBloodPressurePeriod;
  readonly recent: OverviewBloodPressurePeriod;
}
export type OverviewBloodPressureComparisonResult =
  | { readonly comparison: OverviewBloodPressureComparison }
  | { readonly comparison: null; readonly skipped: 'devices' | 'unavailable' };

/** Compare the previous and recent completed weeks only when both have a
 * recorded day, all fourteen days' pairs come from one identified device, no
 * other unit was read and the read was complete. A device change is not
 * evidence of a blood-pressure change. */
export function compareOverviewBloodPressure(
  report: Pick<OverviewChartHealthContext, 'days' | 'limitations'>,
  days: readonly OverviewBloodPressureDay[],
  pairSensors: ReadonlyMap<string, readonly string[]>,
  mixedUnits: boolean,
): OverviewBloodPressureComparisonResult {
  const complete = report.days.filter(day => !day.partial);
  const windows = [complete.slice(-14, -7), complete.slice(-7)].map(window =>
    window.map(day => day.date),
  );
  const sensors = new Set(
    windows.flat().flatMap(date => pairSensors.get(date) ?? []),
  );
  if (sensors.size > 1 || sensors.has(''))
    return { comparison: null, skipped: 'devices' };
  const period = (dates: readonly string[]): OverviewBloodPressurePeriod => {
    const recorded = days.filter(
      day => dates.includes(day.date) && day.systolic && day.diastolic,
    );
    const mean = (pick: (day: OverviewBloodPressureDay) => number) =>
      recorded.reduce((sum, day) => sum + pick(day), 0) / recorded.length;
    return {
      systolic: mean(day => day.systolic!.mean),
      diastolic: mean(day => day.diastolic!.mean),
      recordedDays: recorded.length,
      dates,
    };
  };
  const [previous, recent] = windows.map(period) as [
    OverviewBloodPressurePeriod,
    OverviewBloodPressurePeriod,
  ];
  const finite = [previous, recent].every(
    item => Number.isFinite(item.systolic) && Number.isFinite(item.diastolic),
  );
  if (
    complete.length < 14 ||
    sensors.size !== 1 ||
    !previous.recordedDays ||
    !recent.recordedDays ||
    mixedUnits ||
    report.limitations.includes('quantity_sensor_series_limit_reached') ||
    !finite
  )
    return { comparison: null, skipped: 'unavailable' };
  return { comparison: { previous, recent } };
}

/** Each component's change is the rounded actual difference, never the
 * difference of rounded ends. A rounded zero reads as about the same. */
export function bloodPressureChange(
  comparison: OverviewBloodPressureComparison,
) {
  const delta = (component: 'systolic' | 'diastolic') => {
    const rounded = Math.round(
      comparison.recent[component] - comparison.previous[component],
    );
    return rounded === 0 ? 0 : rounded;
  };
  return { systolic: delta('systolic'), diastolic: delta('diastolic') };
}
