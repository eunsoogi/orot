import type { SqlDatabase } from '@orot/storage';
import {
  projectSelectedPatternBodyMassOperand,
  type readSelectedPatternBodyMassOperand,
} from '../../healthEvidence/healthContext/selectedPatternBodyMassOperand';
import type { SelectedWorkoutOperand } from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import type {
  HealthPatternQuestionOwner,
  Selection,
} from './selectedHealthPatternTypes';
import {
  buildSelectedPatternRegistry,
  measuredRecords,
} from './selectedPatternObservationRegistry';
import { projectSelectedPatternWorkoutEvidence } from './selectedPatternWorkoutEvidence';

type Scope = Parameters<HealthPatternQuestionOwner['readSelectedSeries']>[1];
type Mass = NonNullable<
  Awaited<ReturnType<typeof readSelectedPatternBodyMassOperand>>
>;

/** Same and following day workout/mass readers prove their alignment
 * independently, then use exactly the same original evidence projection. */
export async function projectSelectedPatternWorkoutMassEvidence(
  database: SqlDatabase,
  scope: Scope,
  input: Selection,
  snapshot: {
    value: { workout: SelectedWorkoutOperand; mass: Mass };
    reproveScope(signal: AbortSignal): Promise<boolean>;
    reproveSourceOwner(signal: AbortSignal): Promise<boolean>;
  },
): ReturnType<HealthPatternQuestionOwner['readSelectedSeries']> {
  const { workout, mass } = snapshot.value;
  const evidence = await buildSelectedPatternRegistry(
    database,
    [...workout.records, ...measuredRecords(mass.points)],
    input,
  );
  if (!evidence) return { status: 'non-comparable' };
  if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
    return { status: 'denied' };
  const { registry, references } = evidence;
  const exposure = projectSelectedPatternWorkoutEvidence(
    database,
    workout,
    scope,
    evidence,
    snapshot,
  );
  const outcome = projectSelectedPatternBodyMassOperand(
    mass,
    scope,
    references,
  );
  if (!exposure || !outcome) return { status: 'non-comparable' };
  return {
    status: 'ready',
    registry,
    exposure,
    outcome,
    reproveScope: snapshot.reproveScope,
    reproveSourceOwner: snapshot.reproveSourceOwner,
  };
}
