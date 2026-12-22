import type { HealthPatternPlan } from './healthPatternCatalog';
import type { PatternMeasurementAggregate } from './healthPatternMeasurementReader';
import { sleepStepsAvailability } from './healthPatternSleepStepsCohort';
import { additionalPatternWorkoutAvailability } from './healthPatternWorkoutNextStepsCohorts';
import { admittedStepsPressureAvailability } from './healthPatternStepsPressureCohort';
import { pairedPatternPressure } from './healthPatternPairedPressure';
import { sleepPressureAvailability } from './healthPatternSleepPressureCohorts';
import { stepWorkoutAvailability } from './healthPatternStepWorkoutCohorts';
import { workoutPressureAvailability } from './healthPatternWorkoutPressureCohorts';
import { weekdayWeekendAvailability } from './healthPatternWeekdayWeekend';
import { maximumSelectedStepPackets } from './healthPatternStepAggregate';
import { nextDayStepsMassAvailability } from './healthPatternStepsMassCohort';
import { mealSleepAvailability } from './healthPatternSleepMealCohorts';
import { sleepWeekPartAvailability } from './healthPatternSleepWeekParts';
import { weekdayQuantityAvailability } from './healthPatternWeekdayQuantity';
import { workoutWeekdayWeekendAvailability } from './healthPatternWorkoutWeekdayWeekend';
import { weekdayWorkoutClockAvailability } from './healthPatternWeekdayWorkoutClock';
import type { HealthContextWindow } from './types';

export function supportedMixedPatternAvailability(
  summary: PatternMeasurementAggregate,
  window: HealthContextWindow,
  canSelect?: (plan: HealthPatternPlan) => boolean,
) {
  if (!canSelect) return [];
  const pressure =
    !window.dataAvailableThrough &&
    !summary.limitations.includes('quantity_sensor_series_limit_reached')
      ? pairedPatternPressure(summary.quantities, 'systolic-pressure')
      : undefined;
  const pressureDates = pressure?.source.split(':').every(Boolean)
    ? new Set(pressure.points.map(point => point.date))
    : new Set<string>();
  const stepDates = [...summary.stepMembership.keys()];
  const stepPacketCount = [...summary.stepMembership.values()].reduce(
    (sum, row) => sum + row.packetCount,
    0,
  );
  return [
    ...weekdayWorkoutClockAvailability(summary.workoutDays, canSelect),
    ...(window.dataAvailableThrough
      ? []
      : workoutWeekdayWeekendAvailability(summary.workoutDays, canSelect)),
    ...(!summary.limitations.includes('quantity_sensor_series_limit_reached')
      ? weekdayQuantityAvailability(summary.days, summary.quantities, canSelect)
      : []),
    ...nextDayStepsMassAvailability(summary, canSelect),
    ...(window.dataAvailableThrough
      ? []
      : [
          ...sleepWeekPartAvailability(summary.sleepEpisodes, canSelect),
          ...mealSleepAvailability(
            summary.mealNights,
            summary.mealDays,
            window.timeZone,
            canSelect,
          ),
        ]),
    ...(stepPacketCount <= maximumSelectedStepPackets
      ? weekdayWeekendAvailability('steps', stepDates, canSelect)
      : []),
    ...additionalPatternWorkoutAvailability(
      summary,
      canSelect,
      window.timeZone,
    ),
    ...sleepStepsAvailability(summary),
    ...admittedStepsPressureAvailability(summary, canSelect),
    ...stepWorkoutAvailability(summary, canSelect),
    ...workoutPressureAvailability(
      summary.workoutDays,
      pressureDates,
      canSelect,
      window.timeZone,
    ),
    ...(pressureDates.size && !window.dataAvailableThrough
      ? sleepPressureAvailability(
          summary.sleepEpisodes,
          summary.quantities,
          canSelect,
        )
      : []),
  ];
}
