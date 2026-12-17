import {
  overviewClockWindowCurrent,
  type OverviewClockWitness,
} from './overviewDefaultClockWitness';

export const overviewPointClockField = {
  bloodPressure: 'bloodPressureValidBefore',
  bodyMass: 'bodyMassValidBefore',
  workouts: 'workoutsValidBefore',
  steps: 'stepsValidBefore',
} as const;

export const overviewPointScopes = [
  'bloodPressure',
  'bodyMass',
  'workouts',
  'steps',
] as const;

/** Each expired point facet keeps the exact retained civil-window scope.
 * A shared lease and serial dispatch own publication, not these timestamps. */
export function dueOverviewPointClocks(
  receipt: OverviewClockWitness,
  now: Date,
) {
  if (!overviewClockWindowCurrent(receipt, now)) return [];
  return overviewPointScopes.filter(point => {
    const before = receipt[overviewPointClockField[point]];
    return before !== undefined && now.getTime() >= before;
  });
}
