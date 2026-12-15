import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { runPreviouslyRequestedHealthKit } from '../autoSync';
import {
  loadHealthKitAutoSyncStatus,
  saveHealthKitAutoSyncSelection,
} from '../autoSyncCheckpoint';
import { createHealthKitClient } from '../client';
import { healthKitSample } from '../commonObservations/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { getHealthKitSyncProgress } from '../syncProgress';
import type { HealthKitNativeModule } from '../types';

test('automatic workout sync replays a rejected native anchor once per attempt and writes the external workout once', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  const database = guardedNativeDatabase(connection.database);
  const repository = createRecordRepository(database);
  const now = () => observedAt;
  const apple = healthKitSample('workouts', {
    id: 'AAAAAAAA-1111-4111-8111-111111111111',
    sourceIdentifier: 'com.apple.Health',
  });
  const external = healthKitSample('workouts', {
    id: 'BBBBBBBB-2222-4222-8222-222222222222',
    sourceIdentifier: 'org.example.synthetic.workout',
    startDate: '2026-10-05T09:05:00.000Z',
    endDate: '2026-10-05T09:45:00.000Z',
    value: 34,
  });
  const oldCursor = 'previously-returned-anchor';
  const recoveredCursor = 'newly-issued-anchor';
  const cursorKey = healthKitSampleChangesCheckpointKey('workouts', 'workouts');
  const invalidCursor = Object.assign(
    new Error('Health record cursor is invalid.'),
    { code: 'INVALID_CURSOR' },
  );
  const querySampleChanges = jest
    .fn<
      ReturnType<HealthKitNativeModule['querySampleChanges']>,
      Parameters<HealthKitNativeModule['querySampleChanges']>
    >()
    .mockResolvedValueOnce(page({ addedSamples: [apple], cursor: oldCursor }))
    .mockRejectedValueOnce({ code: 'HEALTHKIT_QUERY_FAILED' })
    // A malformed response can also produce INVALID_CURSOR in the JS client.
    .mockResolvedValueOnce(page({ cursor: '' }))
    .mockRejectedValueOnce(invalidCursor)
    .mockRejectedValueOnce(invalidCursor)
    .mockRejectedValueOnce(invalidCursor)
    .mockResolvedValueOnce(
      page({ addedSamples: [apple, external], cursor: recoveredCursor }),
    )
    .mockResolvedValueOnce(
      page({ addedSamples: [external], cursor: 'incremental-anchor' }),
    );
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
  const refresh = () =>
    runPreviouslyRequestedHealthKit(
      { repository, now, healthKit },
      'automatic',
    );
  const requestedCursors = () =>
    querySampleChanges.mock.calls.map(([query]) => query.cursor);
  const readWorkouts = async () =>
    (
      await repository.listHealthObservationPage(null, 10, {
        category: 'workouts',
        toInclusive: observedAt,
      })
    ).records;
  const appleId = 'healthkit:workouts:' + apple.id;
  const externalId = 'healthkit:workouts:' + external.id;

  try {
    await runMigrations(database);
    await saveHealthKitAutoSyncSelection(repository, ['workouts'], now);
    await expect(refresh()).resolves.toMatchObject({
      status: 'complete',
    });
    const before = await readWorkouts();
    expect(before.map(row => row.id)).toEqual([appleId]);
    expect(await repository.getSyncCheckpoint(cursorKey)).toMatchObject({
      value: oldCursor,
    });

    // Record committed workout writes, including upserts that leave equal rows.
    await database.execute('CREATE TABLE workout_writes (id TEXT NOT NULL)');
    await database.execute(
      'CREATE TRIGGER record_workout_insert AFTER INSERT ON health_observations ' +
        'BEGIN INSERT INTO workout_writes (id) VALUES (new.id); END',
    );
    await database.execute(
      'CREATE TRIGGER record_workout_update AFTER UPDATE ON health_observations ' +
        'BEGIN INSERT INTO workout_writes (id) VALUES (new.id); END',
    );
    for (const expected of [
      [null, oldCursor],
      [null, oldCursor, oldCursor],
      [null, oldCursor, oldCursor, oldCursor, null],
    ]) {
      await expect(refresh()).resolves.toMatchObject({
        status: 'retryable',
        attemptedFeatures: ['workouts'],
      });
      expect(await loadHealthKitAutoSyncStatus(repository)).toMatchObject({
        status: 'retryable',
      });
      expect(await repository.getSyncCheckpoint(cursorKey)).toMatchObject({
        value: oldCursor,
      });
      expect(await readWorkouts()).toEqual(before);
      expect(requestedCursors()).toEqual(expected);
    }

    await expect(refresh()).resolves.toMatchObject({
      status: 'complete',
    });
    const after = await readWorkouts();
    expect(after).toHaveLength(2);
    expect(after).toContainEqual(before[0]);
    expect(after.find(row => row.id === externalId)).toMatchObject({
      effectiveAt: external.startDate,
      endedAt: external.endDate,
      value: { amount: 34, unit: 'min' },
      provenance: {
        sourceRecordIds: [external.id],
        source: { sourceIdentifier: external.sourceIdentifier },
      },
    });
    expect(await repository.getSyncCheckpoint(cursorKey)).toMatchObject({
      value: recoveredCursor,
    });
    await expect(refresh()).resolves.toMatchObject({
      status: 'complete',
    });
    expect(await readWorkouts()).toEqual(after);
    expect(requestedCursors()).toEqual([
      null,
      oldCursor,
      oldCursor,
      oldCursor,
      null,
      oldCursor,
      null,
      recoveredCursor,
    ]);
    expect(
      (await database.execute('SELECT id FROM workout_writes')).rows,
    ).toEqual([{ id: externalId }]);
    expect(requestReadAuthorization).not.toHaveBeenCalled();
  } finally {
    connection.close();
  }
});

test('automatic recovery does not start a historical query after the workout opt-in is withdrawn', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  const database = guardedNativeDatabase(connection.database);
  const repository = createRecordRepository(database);
  const now = () => observedAt;
  const cursorKey = healthKitSampleChangesCheckpointKey('workouts', 'workouts');
  const cursor = 'previously-returned-anchor';
  const querySampleChanges = jest
    .fn<
      ReturnType<HealthKitNativeModule['querySampleChanges']>,
      Parameters<HealthKitNativeModule['querySampleChanges']>
    >()
    .mockResolvedValueOnce(page({ cursor }))
    .mockImplementationOnce(async () => {
      // The first native query was admitted. Withdrawing the local opt-in
      // during that query must retire the proposed historical replay.
      await saveHealthKitAutoSyncSelection(repository, [], now);
      throw { code: 'INVALID_CURSOR' };
    })
    .mockResolvedValueOnce(
      page({
        addedSamples: [healthKitSample('workouts')],
        cursor: 'new-anchor',
      }),
    );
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
  const refresh = () =>
    runPreviouslyRequestedHealthKit(
      { repository, now, healthKit },
      'automatic',
    );
  try {
    await runMigrations(database);
    await saveHealthKitAutoSyncSelection(repository, ['workouts'], now);
    await expect(refresh()).resolves.toMatchObject({ status: 'complete' });

    const interrupted = await refresh();
    expect(
      querySampleChanges.mock.calls.map(([query]) => query.cursor),
    ).toEqual([null, cursor]);
    // Withdrawal retires the Retry row without rewriting the admitted cursor.
    expect(interrupted).toEqual({ status: 'skipped', attemptedFeatures: [] });
    expect(getHealthKitSyncProgress().features).toEqual([]);
    expect(await repository.getSyncCheckpoint(cursorKey)).toMatchObject({
      value: cursor,
    });
    expect(await repository.list('health_observation')).toEqual([]);
    await expect(refresh()).resolves.toMatchObject({ status: 'skipped' });
    expect(querySampleChanges).toHaveBeenCalledTimes(2);
    expect(requestReadAuthorization).not.toHaveBeenCalled();
  } finally {
    connection.close();
  }
});
