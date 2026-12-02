import type { HealthKitNativeModule } from './types';
import type { CommonObservationRepository } from './commonObservations/syncOptions';
import { syncCommonObservationChanges } from './commonObservations/sync';
import { healthKitAutoSyncCheckpointKey } from './autoSyncCheckpoint';

type WorkoutObservationStorage = Pick<
  typeof import('../storage/secureDatabase'),
  | 'openLocalStorage'
  | 'openLocalAgentMemoryDatabase'
  | 'isCurrentLocalAgentMemoryDatabase'
>;

/** Keep the deferred canonical writer loading at the same protected boundary. */
export function loadWorkoutObservationStorage(): Promise<WorkoutObservationStorage> {
  return import('../storage/secureDatabase');
}

/** The wake has no read authority. Recheck the durable workout opt-in and
 * exact active storage/native owner before scheduling the existing importer. */
export async function syncObservedWorkoutChanges(input: {
  repository: CommonObservationRepository;
  healthKit: Pick<HealthKitNativeModule, 'querySampleChanges'>;
  confirmProtected(): Promise<boolean>;
  current(): boolean;
  committedWorkoutOwnerCurrent?: () => boolean;
  now(): string;
}) {
  const key = healthKitAutoSyncCheckpointKey('workouts');
  if (
    !input.current() ||
    (await input.repository.getSyncCheckpoint(key))?.value !== 'requested' ||
    !input.current() ||
    !(await input.confirmProtected()) ||
    !input.current()
  )
    return;
  return syncCommonObservationChanges({
    feature: 'workouts',
    healthKit: input.healthKit,
    repository: input.repository,
    permissionPreviouslyRequested: true,
    operationCurrent: input.current,
    committedWorkoutOwnerCurrent: input.committedWorkoutOwnerCurrent,
    confirmOperationCurrent: input.confirmProtected,
    now: input.now,
  });
}

/** Per-mounted watcher, ties a data receipt to an exact database and clear epoch. */
export function createWorkoutCommitAuthority() {
  let epoch = 0;
  return {
    capture(databaseCurrent: () => boolean) {
      const original = epoch;
      return () => original === epoch && databaseCurrent();
    },
    retire() {
      epoch++;
    },
  };
}
