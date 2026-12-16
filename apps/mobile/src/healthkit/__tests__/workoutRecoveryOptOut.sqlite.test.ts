import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { runPreviouslyRequestedHealthKit } from '../autoSync';
import { saveHealthKitAutoSyncSelection } from '../autoSyncCheckpoint';
import { createHealthKitClient } from '../client';
import { healthKitSample } from '../commonObservations/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import type { HealthKitNativeModule } from '../types';

test.each(['in-flight read', 'queued write'] as const)(
  'an opt-out during a workout recovery %s prevents the page from being imported',
  async boundary => {
    const connection = openSqliteTestDatabase(':memory:');
    const database = guardedNativeDatabase(connection.database);
    const repository = createRecordRepository(database);
    const now = () => observedAt;
    const disable = () => saveHealthKitAutoSyncSelection(repository, [], now);
    let disableAtNextTransaction = false;
    const transaction: typeof repository.transaction = async operation => {
      // Settings can win the write queue after the native query resolves.
      if (disableAtNextTransaction) {
        disableAtNextTransaction = false;
        await disable();
      }
      return repository.transaction(operation);
    };
    const cursor = 'stored-anchor';
    const querySampleChanges = jest
      .fn<
        ReturnType<HealthKitNativeModule['querySampleChanges']>,
        Parameters<HealthKitNativeModule['querySampleChanges']>
      >()
      .mockResolvedValueOnce(page({ cursor }))
      .mockRejectedValueOnce({ code: 'INVALID_CURSOR' })
      .mockImplementationOnce(async () => {
        if (boundary === 'in-flight read') await disable();
        else disableAtNextTransaction = true;
        return page({
          addedSamples: [healthKitSample('workouts')],
          cursor: 'replayed-page',
          hasMore: true,
        });
      })
      .mockResolvedValueOnce(page({ cursor: 'finished-replay' }));
    const requestReadAuthorization = jest.fn();
    const healthKit = createHealthKitClient(
      {
        getAvailability: jest.fn(),
        queryMedicationDefinitions: jest.fn(),
        querySampleChanges,
        querySamples: jest.fn(),
        requestReadAuthorization,
        requestReadAuthorizations: jest.fn(),
      },
      'ios',
    );
    const refreshRepository = { ...repository, transaction };
    const refresh = () =>
      runPreviouslyRequestedHealthKit(
        { repository: refreshRepository, now, healthKit },
        'automatic',
      );
    try {
      await runMigrations(database);
      await saveHealthKitAutoSyncSelection(repository, ['workouts'], now);
      await expect(refresh()).resolves.toMatchObject({ status: 'complete' });
      const interrupted = await refresh();
      expect(await repository.list('health_observation')).toEqual([]);
      expect(interrupted).toMatchObject({ status: 'retryable' });
      expect(
        await repository.getSyncCheckpoint(
          healthKitSampleChangesCheckpointKey('workouts', 'workouts'),
        ),
      ).toMatchObject({ value: cursor });
      await expect(refresh()).resolves.toMatchObject({ status: 'skipped' });
      expect(
        querySampleChanges.mock.calls.map(([request]) => request.cursor),
      ).toEqual([null, cursor, null]);
      expect(requestReadAuthorization).not.toHaveBeenCalled();
    } finally {
      connection.close();
    }
  },
);
