import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  acquireWorkoutReadEpoch,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import {
  bindProtectedLocalRepositories,
  trySaveEmptyDerivedInspection,
} from '../workoutStepAnchorContract';
import {
  derivedInspectionCheckpointKey,
  healthKitAutoSyncRequestKey,
} from '../../healthkit/automaticHealthMetadataKeys';

test('derived inspection stamp binds the exact current request and prior checkpoint on the guarded writer', async () => {
  const fixture = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(fixture.database);
  try {
    await prepareBorrowedDatabase(database);
    const repository = bindProtectedLocalRepositories(
      createRecordRepository(database),
      database,
      () => true,
    );
    const feature = 'restingHeartRate' as const;
    const request = healthKitAutoSyncRequestKey(feature);
    const key = derivedInspectionCheckpointKey(feature);
    const prior = '2035-02-03T12:00:00.000Z';
    const requestedAt = '2035-02-04T12:00:00.000Z';
    const at = '2035-02-05T12:00:00.000Z';
    await repository.putSyncCheckpoint({
      key: request,
      value: 'requested',
      updatedAt: requestedAt,
    });
    const epoch = acquireWorkoutReadEpoch(database);
    const stamp = (
      selection: string,
      checkpoint: { value: string; updatedAt: string } | null,
    ) =>
      trySaveEmptyDerivedInspection(
        repository,
        { feature, requestedAt: selection, prior: checkpoint, at },
        () => true,
      )!();
    await expect(stamp(prior, null)).rejects.toThrow('cursor changed');
    await expect(repository.getSyncCheckpoint(key)).resolves.toBeNull();
    await expect(
      stamp(requestedAt, { value: 'attempted', updatedAt: prior }),
    ).rejects.toThrow('cursor changed');
    await expect(repository.getSyncCheckpoint(key)).resolves.toBeNull();
    await expect(stamp(requestedAt, null)).resolves.toBe(true);
    await expect(stamp(requestedAt, null)).rejects.toThrow('cursor changed');
    await expect(repository.getSyncCheckpoint(key)).resolves.toMatchObject({
      value: 'attempted',
      updatedAt: at,
    });
    expect(epoch?.current()).toBe(true);
    epoch?.dispose();
    await repository.putSyncCheckpoint({
      key: request,
      value: 'disabled',
      updatedAt: requestedAt,
    });
    await expect(
      stamp(requestedAt, { value: 'attempted', updatedAt: at }),
    ).rejects.toThrow('cursor changed');
    await expect(repository.getSyncCheckpoint(key)).resolves.toMatchObject({
      value: 'attempted',
      updatedAt: at,
    });
  } finally {
    await fixture.close();
  }
});
