import { createRecordRepository, runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  bindProtectedLocalRepositories,
  tryAdvanceEmptyCommonObservationAnchor,
} from '../workoutStepAnchorContract';
import type { CommonObservationFeature } from '../../healthkit/commonObservations/types';
import { tryWorkoutReadMetadataAnchor } from '../../healthkit/commonObservations/tryStepAnchor';

test('only exact empty stock anchors use typed metadata and prior cursor compare-and-swap', async () => {
  const f = openOpSqliteFileQueue();
  const db = guardedNativeDatabase(f.database);
  try {
    await runMigrations(db);
    const repository = bindProtectedLocalRepositories(
      createRecordRepository(db),
      db,
      () => true,
    );
    const now = () => '2035-01-01T00:00:00.000Z';
    const options = {
      repository,
      now,
      feature: 'heartRate' as const,
      permissionPreviouslyRequested: true as const,
      healthKit: { querySampleChanges: jest.fn() },
    };
    expect(
      tryWorkoutReadMetadataAnchor(options, true, null, 'next'),
    ).toBeUndefined();
    expect(
      tryWorkoutReadMetadataAnchor(
        {
          ...options,
          feature: 'workouts',
          replayWorkoutHistoryAfterReview: true,
        },
        false,
        null,
        'next',
      ),
    ).toBeUndefined();

    const key = 'healthkit:heartRate:heartRate';
    const advance = (previous: string | null, next: string) =>
      tryAdvanceEmptyCommonObservationAnchor(
        repository,
        'heartRate',
        previous,
        next,
        now,
      )!();
    await expect(advance(null, 'current')).resolves.toBe(true);
    await expect(advance(null, 'stale-initial')).rejects.toThrow(
      'cursor changed',
    );
    await expect(advance('wrong', 'stale-replacement')).rejects.toThrow(
      'cursor changed',
    );
    const invalid = (feature: CommonObservationFeature, at: string) =>
      tryAdvanceEmptyCommonObservationAnchor(
        repository,
        feature,
        'current',
        'forged',
        () => at,
      )!();
    await expect(
      invalid('arbitrary' as CommonObservationFeature, now()),
    ).rejects.toThrow('metadata invalid');
    await expect(invalid('heartRate', 'not-a-timestamp')).rejects.toThrow(
      'metadata invalid',
    );
    await expect(repository.getSyncCheckpoint(key)).resolves.toMatchObject({
      value: 'current',
    });
    await expect(
      repository.getSyncCheckpoint('healthkit:arbitrary:arbitrary'),
    ).resolves.toBeNull();
  } finally {
    await f.close();
  }
});
