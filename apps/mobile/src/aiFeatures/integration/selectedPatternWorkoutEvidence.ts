import type { SqlDatabase } from '@orot/storage';
import type { HealthPatternSeries } from '../../healthEvidence/healthContext/healthPatternPairing';
import {
  projectSelectedPatternWorkoutOperand,
  type SelectedWorkoutOperand,
} from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import { registerSelectedPatternMemberGroup } from './selectedPatternMemberEvidence';
import type { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';

/** Cite each workout on its own, and let a result with too many of them cite
 * a day once. The day's source holds exactly the workouts the day counted. */
export function projectSelectedPatternWorkoutEvidence(
  database: SqlDatabase,
  operand: SelectedWorkoutOperand,
  scope: HealthPatternSeries['scope'],
  {
    registry,
    references,
  }: NonNullable<ReturnType<typeof buildSelectedPatternRegistry>>,
  snapshot: { reproveSourceOwner(signal: AbortSignal): Promise<boolean> },
) {
  return projectSelectedPatternWorkoutOperand(operand, scope, references, day =>
    registerSelectedPatternMemberGroup(database, registry, {
      idPrefix: 'selected-pattern-workouts:',
      locatorKind: 'selected_pattern_workout_members',
      content: 'App-verified complete workout day contributors.',
      measurement: [operand.metric, day.from, day.through],
      ids: day.ids,
      records: operand.records,
      references,
      reproveSourceOwner: snapshot.reproveSourceOwner,
    }),
  );
}
