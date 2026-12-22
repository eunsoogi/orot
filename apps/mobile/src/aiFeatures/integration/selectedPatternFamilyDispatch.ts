import type { SqlDatabase } from '@orot/storage';
import type { HealthPatternPlan } from '../../healthEvidence/healthContext/healthPatternCatalog';
import type { ProtectedPatternOwner } from './protectedPatternReadSnapshot';
import {
  canSelectPatternSleepWorkout,
  createSelectedPatternSleepWorkoutReader,
} from './selectedPatternSleepWorkoutReader';
import {
  selectedWorkoutNextStepsMetric,
  selectedWorkoutSameStepsMetric,
} from '../../healthEvidence/healthContext/healthPatternWorkoutNextStepsCohorts';
import { createSelectedPatternWorkoutNextStepsReader } from './selectedPatternWorkoutNextStepsReader';
import {
  selectedSleepStepsMetric,
  selectedStepsSleepMetric,
} from '../../healthEvidence/healthContext/healthPatternSleepStepsCohort';
import { createSelectedPatternSleepStepsReader } from './selectedPatternSleepStepsReader';
import { selectedSleepMassMetric } from '../../healthEvidence/healthContext/healthPatternSleepMassCohorts';
import { createSelectedPatternSleepMassReader } from './selectedPatternSleepMassReader';
import { selectedWorkoutMassMetric } from '../../healthEvidence/healthContext/healthPatternWorkoutMassCohorts';
import { createSelectedPatternWorkoutMassReader } from './selectedPatternWorkoutMassReader';
import {
  canSelectPatternSleepPressure,
  createSelectedPatternSleepPressureReader,
} from './selectedPatternSleepPressureReader';
import { selectedStepsPressureMetric } from '../../healthEvidence/healthContext/healthPatternStepsPressureCohort';
import { createSelectedPatternStepsPressureReader } from './selectedPatternStepsPressureReader';
import { stepWorkoutPlan } from '../../healthEvidence/healthContext/healthPatternStepWorkoutCohorts';
import { createSelectedPatternStepWorkoutReader } from './selectedPatternStepWorkoutReader';
import { workoutPressurePlan } from '../../healthEvidence/healthContext/healthPatternWorkoutPressureCohorts';
import { createSelectedPatternWorkoutPressureReader } from './selectedPatternWorkoutPressureReader';
import { weekdayWeekendMetric } from '../../healthEvidence/healthContext/healthPatternWeekdayWeekend';
import { createSelectedPatternWeekdayStepsReader } from './selectedPatternWeekdayStepsReader';
import { selectedNextWorkoutMassMetric } from '../../healthEvidence/healthContext/healthPatternNextWorkoutMassCohorts';
import { createSelectedPatternNextWorkoutMassReader } from './selectedPatternNextWorkoutMassReader';
import { selectedSleepWeekPartMetric } from '../../healthEvidence/healthContext/healthPatternSleepWeekParts';
import { createSelectedPatternSleepWeekPartsReader } from './selectedPatternSleepWeekPartsReader';
import { selectedMealSleepMetric } from '../../healthEvidence/healthContext/healthPatternMealNight';
import { createSelectedPatternSleepMealReader } from './selectedPatternSleepMealReader';
import { selectedStepsMassAlignment } from '../../healthEvidence/healthContext/healthPatternStepsMassCohort';
import { createSelectedPatternStepMassReader } from './selectedPatternStepMassReader';
import { weekdayQuantityMetric } from '../../healthEvidence/healthContext/healthPatternWeekdayQuantity';
import { createSelectedPatternWeekdayQuantityReader } from './selectedPatternWeekdayQuantityReader';
import { selectedWeekdayWeekendWorkoutMetric } from '../../healthEvidence/healthContext/healthPatternWorkoutWeekdayWeekend';
import { createSelectedPatternWorkoutWeekdayWeekendReader } from './selectedPatternWorkoutWeekdayWeekendReader';
import { weekdayWorkoutClockMetric } from '../../healthEvidence/healthContext/healthPatternWeekdayWorkoutClock';
import { createSelectedPatternWeekdayWorkoutClockReader } from './selectedPatternWeekdayWorkoutClockReader';
const families = [
  [weekdayWorkoutClockMetric, createSelectedPatternWeekdayWorkoutClockReader],
  [
    selectedWeekdayWeekendWorkoutMetric,
    createSelectedPatternWorkoutWeekdayWeekendReader,
  ],
  [weekdayQuantityMetric, createSelectedPatternWeekdayQuantityReader],
  [selectedSleepWeekPartMetric, createSelectedPatternSleepWeekPartsReader],
  [selectedMealSleepMetric, createSelectedPatternSleepMealReader],
  [selectedStepsMassAlignment, createSelectedPatternStepMassReader],
  [selectedNextWorkoutMassMetric, createSelectedPatternNextWorkoutMassReader],
  [
    (plan: HealthPatternPlan) => weekdayWeekendMetric(plan) === 'steps',
    createSelectedPatternWeekdayStepsReader,
  ],
  [canSelectPatternSleepWorkout, createSelectedPatternSleepWorkoutReader],
  [
    (plan: HealthPatternPlan) =>
      selectedWorkoutNextStepsMetric(plan) ||
      selectedWorkoutSameStepsMetric(plan),
    createSelectedPatternWorkoutNextStepsReader,
  ],
  [
    (plan: HealthPatternPlan) =>
      selectedSleepStepsMetric(plan) || selectedStepsSleepMetric(plan),
    createSelectedPatternSleepStepsReader,
  ],
  [selectedSleepMassMetric, createSelectedPatternSleepMassReader],
  [selectedWorkoutMassMetric, createSelectedPatternWorkoutMassReader],
  [canSelectPatternSleepPressure, createSelectedPatternSleepPressureReader],
  [selectedStepsPressureMetric, createSelectedPatternStepsPressureReader],
  [stepWorkoutPlan, createSelectedPatternStepWorkoutReader],
  [workoutPressurePlan, createSelectedPatternWorkoutPressureReader],
] as const;

export function supportsSelectedPatternFamily(plan: HealthPatternPlan) {
  return families.some(([isMatch]) => isMatch(plan));
}

/** Recommendation admission and execution walk the same exact predicates. */
export function bindSelectedPatternFamilies(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
) {
  const bound = families.map(([isMatch, create]) => ({
    isMatch,
    read: create(database, owner),
  }));
  return (plan: HealthPatternPlan) =>
    bound.find(({ isMatch }) => isMatch(plan))?.read;
}
