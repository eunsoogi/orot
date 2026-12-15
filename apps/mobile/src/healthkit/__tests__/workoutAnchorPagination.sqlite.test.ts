import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { saveHealthKitAutoSyncSelection } from '../autoSyncCheckpoint';
import { createHealthKitClient } from '../client';
import { syncCommonObservationChanges } from '../commonObservations/sync';
import { healthKitSample } from '../commonObservations/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import type { HealthKitNativeModule } from '../types';

test.each([
  { mode: 'incremental', recovering: false },
  { mode: 'replay', recovering: true },
])(
  'keeps the durable $mode anchor if a subsequent workout page rejects its cursor',
  async ({ recovering }) => {
    const connection = openSqliteTestDatabase(':memory:');
    const database = guardedNativeDatabase(connection.database);
    const repository = createRecordRepository(database);
    const apple = healthKitSample('workouts', {
      id: 'AAAAAAAA-1111-4111-8111-111111111111',
      sourceIdentifier: 'com.apple.Health',
    });
    const sourceIdentifier = 'org.example.synthetic.workout';
    const first = healthKitSample('workouts', {
      id: 'BBBBBBBB-2222-4222-8222-222222222222',
      sourceIdentifier,
    });
    const last = healthKitSample('workouts', {
      id: 'CCCCCCCC-3333-4333-8333-333333333333',
      sourceIdentifier,
    });
    const old = 'prior-anchor';
    const middle = 'intermediate-anchor';
    const final = 'completed-anchor';
    const cursorKey = healthKitSampleChangesCheckpointKey(
      'workouts',
      'workouts',
    );
    const invalidCursor = { code: 'INVALID_CURSOR' };
    const querySampleChanges = jest.fn<
      ReturnType<HealthKitNativeModule['querySampleChanges']>,
      Parameters<HealthKitNativeModule['querySampleChanges']>
    >();
    const healthKit = createHealthKitClient(
      {
        getAvailability: jest.fn(),
        queryMedicationDefinitions: jest.fn(),
        querySampleChanges,
        querySamples: jest.fn(),
        requestReadAuthorization: jest.fn(),
        requestReadAuthorizations: jest.fn(),
      },
      'ios',
    );
    const sync = (now = observedAt) =>
      syncCommonObservationChanges({
        feature: 'workouts',
        healthKit,
        repository,
        now: () => now,
        permissionPreviouslyRequested: true,
      });
    const requestedCursors = () =>
      querySampleChanges.mock.calls.map(([query]) => query.cursor);
    const firstPage = page({
      addedSamples: recovering ? [apple, first] : [first],
      cursor: middle,
      hasMore: true,
    });

    try {
      await runMigrations(database);
      await saveHealthKitAutoSyncSelection(
        repository,
        ['workouts'],
        () => observedAt,
      );
      querySampleChanges.mockResolvedValueOnce(
        page({ addedSamples: [apple], cursor: old }),
      );
      await expect(sync()).resolves.toMatchObject({ upserted: 1 });

      if (recovering) querySampleChanges.mockRejectedValueOnce(invalidCursor);
      querySampleChanges
        .mockResolvedValueOnce(firstPage)
        .mockRejectedValueOnce(invalidCursor);
      // An incremental page can advance its own cursor. A replay leaves the
      // previous checkpoint in SQLite until the traversal finishes.
      await expect(sync()).rejects.toMatchObject(invalidCursor);
      const interruptedCursors = recovering
        ? [null, old, null, middle]
        : [null, old, middle];
      expect(requestedCursors()).toEqual(interruptedCursors);
      expect(await repository.getSyncCheckpoint(cursorKey)).toMatchObject({
        value: recovering ? old : middle,
      });
      const committed = await repository.list('health_observation');
      expect(committed.map(row => row.id).sort()).toEqual(
        [apple, first].map(row => 'healthkit:workouts:' + row.id),
      );

      const enqueueCompletion = () => {
        if (recovering)
          querySampleChanges
            .mockRejectedValueOnce(invalidCursor)
            .mockResolvedValueOnce(firstPage);
        querySampleChanges.mockResolvedValueOnce(
          page({ addedSamples: [first, last], cursor: final }),
        );
      };
      const resumedCursors = recovering ? [old, null, middle] : [middle];
      const resumeTime = '2026-10-06T10:00:00.000Z';

      // Fail the SQLite checkpoint write after the final workout is inserted.
      // That page must roll back without discarding the prior committed page.
      await database.execute(
        'CREATE TRIGGER reject_final_anchor BEFORE INSERT ON healthkit_sync_checkpoints ' +
          "WHEN new.value = 'completed-anchor' " +
          "BEGIN SELECT RAISE(ABORT, 'synthetic checkpoint failure'); END",
      );
      enqueueCompletion();
      await expect(sync(resumeTime)).rejects.toThrow(
        'synthetic checkpoint failure',
      );
      expect(requestedCursors()).toEqual([
        ...interruptedCursors,
        ...resumedCursors,
      ]);
      expect(await repository.getSyncCheckpoint(cursorKey)).toMatchObject({
        value: recovering ? old : middle,
      });
      expect(await repository.list('health_observation')).toEqual(committed);
      await database.execute('DROP TRIGGER reject_final_anchor');

      enqueueCompletion();
      // The later ingestion timestamp distinguishes identity reuse from a rewrite
      // of the first committed workout, even if its visible data is identical.
      await expect(sync(resumeTime)).resolves.toMatchObject({
        status: 'complete',
        upserted: 1,
      });
      expect(requestedCursors()).toEqual([
        ...interruptedCursors,
        ...resumedCursors,
        ...resumedCursors,
      ]);
      expect(await repository.getSyncCheckpoint(cursorKey)).toMatchObject({
        value: final,
      });
      const records = await repository.list('health_observation');
      expect(records).toHaveLength(3);
      expect(records).toEqual(expect.arrayContaining(committed));
      expect(
        records.find(row => row.id === 'healthkit:workouts:' + last.id),
      ).toMatchObject({ provenance: { sourceRecordIds: [last.id] } });
    } finally {
      connection.close();
    }
  },
);
