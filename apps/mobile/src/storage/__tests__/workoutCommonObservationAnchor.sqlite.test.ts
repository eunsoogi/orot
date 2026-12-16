import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  bindProtectedLocalRepositories,
  tryAdvanceEmptyCommonObservationAnchor,
} from '../workoutStepAnchorContract';
import type { CommonObservationFeature } from '../../healthkit/commonObservations/types';
import { tryWorkoutReadMetadataAnchor } from '../../healthkit/commonObservations/tryStepAnchor';
import {
  beginHealthSyncPhaseTiming,
  observeHealthSyncTiming,
} from '../../healthkit/syncTimingDiagnostic';

test('only exact empty stock anchors use typed metadata and prior cursor compare-and-swap', async () => {
  const f = openOpSqliteFileQueue();
  const db = guardedNativeDatabase(f.database);
  try {
    await prepareBorrowedDatabase(db);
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
    const stopTiming = observeHealthSyncTiming(() => undefined);
    let monotonicTime = 1;
    const clock = jest
      .spyOn(performance, 'now')
      .mockImplementation(() => monotonicTime);
    try {
      const instrumentation = beginHealthSyncPhaseTiming()!;
      const committed = tryWorkoutReadMetadataAnchor(
        { ...options, instrumentation },
        false,
        null,
        'current',
      );
      monotonicTime = 24;
      await expect(committed).resolves.toBe(true);
      monotonicTime = 25;
      expect(instrumentation.snapshot()).toEqual({
        durationMs: 24,
        sourceWaitMs: 0,
        storageCommitMs: 23,
      });
    } finally {
      clock.mockRestore();
      stopTiming();
    }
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
