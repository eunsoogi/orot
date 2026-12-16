import { createRecordRepository, runMigrations } from '@orot/storage';
import type { RecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  saveHealthKitAutoSyncSelection,
  type HealthKitAutoSyncFeature,
} from '../autoSyncCheckpoint';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { observedAt } from '../commonObservations/testSupport/sync';
import type { HealthKitNativeModule } from '../types';

type Request = Parameters<HealthKitNativeModule['querySampleChanges']>[0];

/** A settable clock so a test can move past the manual replay window. */
export function replayWindowClock(start = observedAt) {
  let at = Date.parse(start);
  return {
    now: () => new Date(at).toISOString(),
    advance: (ms: number) => {
      at += ms;
    },
  };
}

/** Workout reads that restart from the beginning of the history. */
export const workoutReplays = (query: jest.Mock) =>
  query.mock.calls.filter(
    ([request]: [Request]) =>
      request.feature === 'workouts' && request.cursor === null,
  ).length;

export const workoutReads = (query: jest.Mock) =>
  query.mock.calls.filter(
    ([request]: [Request]) => request.feature === 'workouts',
  ).length;

/** An in-memory repository with the given selection and existing heart rate
 * and workout anchors, so a replay is distinguishable from a first read. */
export async function withWorkoutReplayRepository(
  selection: readonly HealthKitAutoSyncFeature[],
  test: (repository: RecordRepository) => Promise<void>,
) {
  const f = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(f.database);
    const repository = createRecordRepository(f.database);
    await saveHealthKitAutoSyncSelection(
      repository,
      selection,
      () => observedAt,
    );
    await repository.transaction(async writer => {
      for (const feature of ['heartRate', 'workouts'] as const) {
        await writer.putSyncCheckpoint({
          key: healthKitSampleChangesCheckpointKey(feature, feature),
          value: `${feature}-anchor`,
          updatedAt: observedAt,
        });
      }
    });
    await test(repository);
  } finally {
    f.close();
  }
}
