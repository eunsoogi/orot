import {
  combineObservationMembers,
  setObservationMembers,
} from '../../healthEvidence/overviewObservationMembers';
import { compareHealthKitTimestamps } from '../../healthkit/commonObservations/time';
import {
  pairBloodPressureComponents,
  type BloodPressureComponentRecord,
} from '../../healthkit/bloodPressure/readingPairs';
import type { OverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { t } from '../../i18n';
import { overviewChartDays } from './overviewChartDays';
import {
  compareOverviewBloodPressure,
  type OverviewBloodPressureComparison,
} from './overviewBloodPressureComparison';
import { overviewMetricSourceNames } from './overviewMetricSourceNames';
import type { OverviewMetricProjection } from './metricProjection';

/** One stored component with the fields Home needs; values stay unrounded. */
export interface OverviewBloodPressureComponent extends BloodPressureComponentRecord {
  readonly amount: number;
  readonly unit: string;
  /** Device key: source identifier plus product type (quantitySensorSourceSql). */
  readonly sensor: string;
  readonly identifier: string | null;
  readonly name: string | null;
}
export interface OverviewBloodPressureStat {
  readonly mean: number;
  readonly minimum: number;
  readonly maximum: number;
}
export interface OverviewBloodPressureDay {
  readonly date: string;
  readonly partial: boolean;
  /** Both means always come from the same admitted pairs. */
  readonly samples: number;
  readonly systolic: OverviewBloodPressureStat | null;
  readonly diastolic: OverviewBloodPressureStat | null;
}
export interface OverviewBloodPressureDetail {
  readonly systolic: number;
  readonly diastolic: number;
  /** Every window day, oldest first; days without an admitted pair are empty. */
  readonly days: readonly OverviewBloodPressureDay[];
  /** Device keys of admitted pairs; '' marks a pair without a source identifier. */
  readonly sensors: readonly string[];
  readonly mixedUnits: boolean;
  /** One-sided, conflicting, invalid or non-mmHg readings left out of every value. */
  readonly excluded: number;
  /** Pair-based week comparison, or why Recent Changes skips it. */
  readonly comparison: OverviewBloodPressureComparison | null;
  readonly comparisonSkipped?: 'devices' | 'unavailable';
}

type Admitted = {
  readonly at: string;
  readonly systolic: number;
  readonly diastolic: number;
  readonly sensor: string;
  readonly identified: boolean;
  readonly name: string | null;
  readonly components: readonly OverviewBloodPressureComponent[];
};

const usable = (value: number) => Number.isFinite(value) && value > 0;

/** Admit only same-correlation pairs. Identical pairs from several devices
 * count once (first device key wins); differing values at one instant are a
 * conflict and are never averaged or chosen between. */
function admitPairs(components: readonly OverviewBloodPressureComponent[]) {
  let excluded = 0;
  let mixedUnits = false;
  const byInstant = new Map<number, Admitted[]>();
  for (const pair of pairBloodPressureComponents(components)) {
    const { systolic, diastolic } = pair;
    // Any other unit in the period skips comparison, paired or not.
    if ([systolic, diastolic].some(item => item && item.unit !== 'mmHg')) {
      mixedUnits = true;
      excluded += 1;
      continue;
    }
    if (!systolic || !diastolic) {
      excluded += 1;
      continue;
    }
    if (
      !usable(systolic.amount) ||
      !usable(diastolic.amount) ||
      systolic.amount <= diastolic.amount
    ) {
      excluded += 1;
      continue;
    }
    const instant = Date.parse(pair.effectiveAt);
    if (!Number.isFinite(instant)) {
      excluded += 1;
      continue;
    }
    const group = byInstant.get(instant) ?? [];
    group.push({
      at: pair.effectiveAt,
      systolic: systolic.amount,
      diastolic: diastolic.amount,
      sensor: systolic.sensor,
      identified: Boolean(systolic.identifier),
      name: systolic.name,
      components: [systolic, diastolic],
    });
    byInstant.set(instant, group);
  }
  const admitted: Admitted[] = [];
  for (const group of byInstant.values()) {
    const [first] = group;
    if (
      group.some(
        item =>
          item.systolic !== first!.systolic ||
          item.diastolic !== first!.diastolic,
      )
    ) {
      excluded += group.length;
      continue;
    }
    // Identical duplicates are one measurement, not a conflict.
    admitted.push(
      [...group].sort((a, b) => a.sensor.localeCompare(b.sensor))[0]!,
    );
  }
  return { admitted, excluded, mixedUnits };
}

function stat(values: readonly number[]): OverviewBloodPressureStat {
  return {
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    minimum: Math.min(...values),
    maximum: Math.max(...values),
  };
}

/** Blood pressure is a point reading: the headline is the latest real pair,
 * the chart is a daily mean of admitted pairs, and nothing is interpolated. */
export function projectOverviewBloodPressure(
  report: Pick<OverviewChartHealthContext, 'window' | 'days' | 'limitations'>,
  components: readonly OverviewBloodPressureComponent[],
): { projection: OverviewMetricProjection | null; unpaired: boolean } {
  const { admitted, excluded, mixedUnits } = admitPairs(components);
  const dayOf = (item: Admitted) => {
    const at = Date.parse(item.at);
    return report.days.find(
      day =>
        Date.parse(day.fromInclusive) <= at && at < Date.parse(day.toExclusive),
    );
  };
  const placed = admitted.flatMap(item => {
    const day = dayOf(item);
    return day ? [{ ...item, date: day.date }] : [];
  });
  if (!placed.length)
    return { projection: null, unpaired: components.length > 0 };
  const latest = [...placed].sort(
    (a, b) =>
      compareHealthKitTimestamps(b.at, a.at) ||
      a.sensor.localeCompare(b.sensor),
  )[0]!;
  const days = overviewChartDays(report, report.days.length + 1).map(day => {
    const pairs = placed.filter(item => item.date === day.date);
    return {
      date: day.date,
      partial: day.partial,
      samples: pairs.length,
      systolic: pairs.length ? stat(pairs.map(item => item.systolic)) : null,
      diastolic: pairs.length ? stat(pairs.map(item => item.diastolic)) : null,
    };
  });
  const sourceNames = overviewMetricSourceNames(placed);
  const sensorKey = (item: (typeof placed)[number]) =>
    item.identified ? item.sensor : '';
  const pairSensors = new Map<string, string[]>();
  for (const item of placed)
    pairSensors.set(item.date, [
      ...(pairSensors.get(item.date) ?? []),
      sensorKey(item),
    ]);
  const compared = compareOverviewBloodPressure(
    report,
    days,
    pairSensors,
    mixedUnits,
  );
  const comparison = compared.comparison;
  const projection: OverviewMetricProjection = {
    metric: 'bloodPressure',
    unit: 'mmHg',
    source: sourceNames.join(', ') || t('overview.sourceUnknown'),
    measuredAt: latest.at,
    latest: { date: latest.date, value: latest.systolic },
    timeZone: report.window.timeZone,
    days: days.slice(-7).map(day => ({
      date: day.date,
      partial: day.partial,
      value: day.systolic?.mean ?? null,
      ...(day.systolic
        ? {
            range: {
              minimum: day.systolic.minimum,
              maximum: day.systolic.maximum,
              samples: day.samples,
            },
          }
        : {}),
    })),
    comparison: comparison
      ? {
          previous: comparison.previous.systolic,
          recent: comparison.recent.systolic,
          previousCoverage: comparison.previous.recordedDays,
          recentCoverage: comparison.recent.recordedDays,
          previousDates: comparison.previous.dates,
          recentDates: comparison.recent.dates,
        }
      : null,
    bloodPressure: {
      systolic: latest.systolic,
      diastolic: latest.diastolic,
      days,
      sensors: [...new Set(placed.map(sensorKey))].sort(),
      mixedUnits,
      excluded,
      comparison,
      ...(compared.comparison ? {} : { comparisonSkipped: compared.skipped }),
    },
  };
  if (projection.comparison) {
    const dates = new Set([
      ...projection.comparison.previousDates,
      ...projection.comparison.recentDates,
    ]);
    setObservationMembers(
      projection.comparison,
      combineObservationMembers(
        placed
          .filter(pair => dates.has(pair.date))
          .flatMap(pair => pair.components),
      ),
    );
  }
  return { unpaired: false, projection };
}
