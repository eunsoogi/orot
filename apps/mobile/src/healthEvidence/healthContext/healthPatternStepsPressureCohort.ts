import { shiftDate } from './calendarDate';
import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  pairedPatternPressure,
  type PatternPressureMetric,
} from './healthPatternPairedPressure';
import { maximumSelectedStepPackets } from './healthPatternStepAggregate';
import { measuredAvailability } from './healthPatternSummaryCohort';
import type { HealthQuantitySeries } from './types';

type Steps = ReadonlyMap<string, { steps: number; packetCount: number }>;

export function selectedStepsPressureMetric(
  plan: HealthPatternPlan,
): PatternPressureMetric | undefined {
  if (
    healthPatternPlanById(plan.id) === plan &&
    plan.exposure === 'steps' &&
    (plan.alignment === 'same_civil_day' ||
      plan.alignment === 'following_civil_day') &&
    plan.group === 'lower_vs_upper_observed' &&
    (plan.outcome === 'systolic-pressure' ||
      plan.outcome === 'diastolic-pressure')
  )
    return plan.outcome;
}

/** Pair by local civil dates, not elapsed hours, UTC date, or nearest points. */
export function stepDateForPressureDay(
  alignment: HealthPatternPlan['alignment'],
  pressureDate: string,
) {
  return alignment === 'following_civil_day'
    ? shiftDate(pressureDate, -1)
    : pressureDate;
}

export function stepsPressureAvailability(
  steps: Steps,
  quantities: readonly HealthQuantitySeries[],
  canSelect: (plan: HealthPatternPlan) => boolean,
  alignment: 'same_civil_day' | 'following_civil_day' = 'same_civil_day',
) {
  return (['systolic-pressure', 'diastolic-pressure'] as const).flatMap(
    metric => {
      const pressure = pairedPatternPressure(quantities, metric);
      if (!pressure) return [];
      const pairs = pressure.points.flatMap(point => {
        const step = steps.get(stepDateForPressureDay(alignment, point.date));
        return step ? [step] : [];
      });
      if (
        pairs.reduce((sum, pair) => sum + pair.packetCount, 0) >
        maximumSelectedStepPackets
      )
        return [];
      return measuredAvailability(
        'steps',
        metric,
        pairs.map(pair => ({
          exposure: pair.steps,
          selectedReferenceCount: 2,
        })),
        alignment,
      ).filter(row => {
        const plan = healthPatternPlanById(row.planId);
        return plan !== undefined && canSelect(plan);
      });
    },
  );
}

/** The protected aggregate already holds admissible Steps and paired pressure summaries. */
export function admittedStepsPressureAvailability(
  report: Readonly<{
    stepMembership: Steps;
    quantities: readonly HealthQuantitySeries[];
    limitations: readonly string[];
  }>,
  canSelect?: (plan: HealthPatternPlan) => boolean,
) {
  if (
    !canSelect ||
    report.limitations.includes('quantity_sensor_series_limit_reached')
  )
    return [];
  return [
    ...stepsPressureAvailability(
      report.stepMembership,
      report.quantities,
      canSelect,
    ),
    ...stepsPressureAvailability(
      report.stepMembership,
      report.quantities,
      canSelect,
      'following_civil_day',
    ),
  ];
}
