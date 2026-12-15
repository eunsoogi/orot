import { compareTimestamps } from '@orot/domain';
import { shiftDate } from './calendarDate';
import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import { maximumSelectedStepPackets } from './healthPatternStepAggregate';
import { measuredAvailability } from './healthPatternSummaryCohort';
import type { HealthContextDay, HealthQuantitySeries } from './types';

type StepMassAlignment = 'same_civil_day' | 'following_civil_day';
type Aggregates = Readonly<{
  days: readonly HealthContextDay[];
  quantities: readonly HealthQuantitySeries[];
  stepMembership: ReadonlyMap<string, { steps: number; packetCount: number }>;
  limitations: readonly string[];
}>;

export function selectedStepsMassAlignment(
  plan: HealthPatternPlan,
): StepMassAlignment | undefined {
  if (
    healthPatternPlanById(plan.id) === plan &&
    plan.exposure === 'steps' &&
    plan.outcome === 'body-mass' &&
    plan.group === 'lower_vs_upper_observed' &&
    (plan.alignment === 'same_civil_day' ||
      plan.alignment === 'following_civil_day')
  )
    return plan.alignment;
}

export function stepsDateForMeasuredMass(
  alignment: StepMassAlignment,
  massDate: string,
) {
  return alignment === 'following_civil_day'
    ? shiftDate(massDate, -1)
    : massDate;
}

/** A single original measurement on a complete local day, never a daily
 * average or a selection of one out of multiple same-day measurements. */
export function nextDayPatternMassPoints(
  series: readonly HealthQuantitySeries[],
  calendar: readonly HealthContextDay[],
) {
  const matching = series.filter(row => row.concept === 'body_mass');
  const one = matching.length === 1 ? matching[0] : undefined;
  if (!one || one.unit !== 'kg' || !one.source.split(':').every(Boolean))
    return;
  const days = new Map(
    calendar.filter(day => !day.partial).map(day => [day.date, day]),
  );
  const points = new Map<string, HealthQuantitySeries['days'][number] | null>();
  for (const row of one.days) {
    const day = days.get(row.date);
    if (!day) continue;
    const valid =
      row.samples === 1 &&
      row.firstAt === row.lastAt &&
      Number.isFinite(row.latest) &&
      row.latest > 0 &&
      compareTimestamps(row.firstAt, day.fromInclusive) >= 0 &&
      compareTimestamps(row.lastAt, day.toExclusive) < 0;
    points.set(row.date, valid && !points.has(row.date) ? row : null);
  }
  return {
    source: one.source,
    points: [...points.values()].flatMap(row => (row ? [row] : [])),
  };
}

export function nextDayStepsMassAvailability(
  report: Aggregates,
  canSelect?: (plan: HealthPatternPlan) => boolean,
) {
  const plan = healthPatternPlanById(
    'following_civil_day:steps:body-mass:lower_vs_upper_observed',
  );
  if (
    !plan ||
    !canSelect?.(plan) ||
    report.limitations.includes('quantity_sensor_series_limit_reached')
  )
    return [];
  const mass = nextDayPatternMassPoints(report.quantities, report.days);
  if (!mass) return [];
  const matched = mass.points.flatMap(row => {
    const step = report.stepMembership.get(
      stepsDateForMeasuredMass('following_civil_day', row.date),
    );
    return step ? [step] : [];
  });
  if (
    matched.reduce((sum, row) => sum + row.packetCount, 0) >
    maximumSelectedStepPackets
  )
    return [];
  return measuredAvailability(
    'steps',
    'body-mass',
    matched.map(row => ({
      exposure: row.steps,
      selectedReferenceCount: 2,
    })),
    'following_civil_day',
    'lower_vs_upper_observed',
  );
}
