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
import { selectedPatternMemberLimit } from './healthPatternMemberLimit';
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
  const memberLimit = selectedPatternMemberLimit(window);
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
    ...weekdayWorkoutClockAvailability(
      summary.workoutDays,
      canSelect,
      memberLimit,
    ),
    ...(window.dataAvailableThrough
      ? []
      : workoutWeekdayWeekendAvailability(
          summary.workoutDays,
          canSelect,
          memberLimit,
        )),
    ...(!summary.limitations.includes('quantity_sensor_series_limit_reached')
      ? weekdayQuantityAvailability(summary.days, summary.quantities, canSelect)
      : []),
    ...nextDayStepsMassAvailability(summary, memberLimit, canSelect),
    ...(window.dataAvailableThrough
      ? []
      : [
          ...sleepWeekPartAvailability(
            summary.sleepEpisodes,
            canSelect,
            memberLimit,
          ),
          ...mealSleepAvailability(
            summary.mealNights,
            summary.mealDays,
            window.timeZone,
            canSelect,
            memberLimit,
          ),
        ]),
    ...(stepPacketCount <= memberLimit
      ? weekdayWeekendAvailability('steps', stepDates, canSelect)
      : []),
    ...additionalPatternWorkoutAvailability(
      summary,
      canSelect,
      window.timeZone,
      memberLimit,
    ),
    ...sleepStepsAvailability(summary, memberLimit),
    ...admittedStepsPressureAvailability(summary, memberLimit, canSelect),
    ...stepWorkoutAvailability(summary, memberLimit, canSelect),
    ...workoutPressureAvailability(
      summary.workoutDays,
      pressureDates,
      canSelect,
      memberLimit,
      window.timeZone,
    ),
    ...(pressureDates.size && !window.dataAvailableThrough
      ? sleepPressureAvailability(
          summary.sleepEpisodes,
          summary.quantities,
          canSelect,
          memberLimit,
        )
      : []),
  ];
}
