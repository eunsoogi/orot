import { createRecordRepository, runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { createBoundReadResultWitness } from '../../storage/boundReadResultWitness';
import {
  readmitSettledRecentPair,
  settleRecentPublication,
} from '../../storage/settledRecentPublication';
import {
  guardedNativeDatabase,
  acquireWorkoutReadEpoch,
} from '../../storage/protectedReadEpoch';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import {
  healthKitAutoSyncCheckpointKey,
  healthKitAutoSyncStatusCheckpointKey,
} from '../autoSyncCheckpoint';
import { runPreviouslyRequestedHealthKit } from '../autoSync';
import { healthKit, page } from '../commonObservations/testSyncSupport';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';

test.each([
  'normal',
  'unknown',
  'foreign',
  'unconfirmed',
  'legacy',
  'anchor',
  'status-changed',
  'lock',
] as const)(
  'recent presentation alone can tolerate an exact aggregate write [%s]',
  async scenario => {
    const fixture = openOpSqliteFileQueue();
    const { DatabaseSync } = require('node:sqlite');
    const physical = new DatabaseSync(fixture.filename);
    let hasStatus = false;
    const database = guardedNativeDatabase(
      fixture.database,
      undefined,
      scenario === 'legacy'
        ? undefined
        : async (work, observe) => {
            // The real SQLite fixture commits before this modeled driver receipt.
            await fixture.database.transaction(work);
            if (!(scenario === 'unconfirmed' && hasStatus))
              observe('committed');
          },
    );
    await runMigrations(database);
    const repository = bindProtectedLocalRepositories(
      createRecordRepository(database),
      database,
      () => true,
    );
    const baseline = '2026-12-01T00:00:00.000Z';
    const warmed = '2026-12-01T00:00:02.000Z';
    const active = () => true;
    const admit = jest.fn();
    try {
      await repository.putSyncCheckpoint({
        key: healthKitAutoSyncCheckpointKey('workouts'),
        value: 'requested',
        updatedAt: baseline,
      });
      await repository.putSyncCheckpoint({
        key: healthKitSampleChangesCheckpointKey('workouts', 'workouts'),
        value: 'same-cursor',
        updatedAt: baseline,
      });
      await repository.putSyncCheckpoint({
        key: healthKitAutoSyncStatusCheckpointKey,
        value: scenario === 'status-changed' ? 'retryable' : 'complete',
        updatedAt: baseline,
      });
      const witness = createBoundReadResultWitness(database, active, {
        requireSettledOwner: true,
      })!;
      const workout = acquireWorkoutReadEpoch(database)!;
      await witness.sample(database);
      const media = settleRecentPublication(
        database,
        witness,
        'media',
        [],
        false,
        active,
      )!;
      const material = settleRecentPublication(
        database,
        witness,
        'material',
        [],
        false,
        active,
      )!;
      const strict = jest.fn();
      witness.beforeRetire(strict);
      const onRetire = jest.fn();
      media.beforeRetire(onRetire);
      const readmit = (allowed = true) =>
        readmitSettledRecentPair(
          {
            media: { receipt: media, frontier: media.frontier },
            material: { receipt: material, frontier: material.frontier },
            firstPageOnly: true,
            activeOwner: active,
            protectedReadable: async () => allowed,
          },
          admit,
        );
      const stamp = () =>
        database.execute(
          'SELECT total_changes() as local, data_version FROM pragma_data_version',
        );
      const before = (await stamp()).rows[0];
      expect(await readmit()).toBe(true);
      hasStatus = true;
      const update = await runPreviouslyRequestedHealthKit(
        {
          repository,
          healthKit: healthKit([
            page({
              cursor: scenario === 'anchor' ? 'new-cursor' : 'same-cursor',
            }),
          ]),
          now: () => warmed,
        },
        'automatic',
      );
      expect(update).toMatchObject({
        status: scenario === 'unconfirmed' ? 'retryable' : 'complete',
        attemptedFeatures: ['workouts'],
      });
      expect(strict).toHaveBeenCalledTimes(1);
      expect(witness.current()).toBe(false);
      expect(
        await repository.getSyncCheckpoint(
          healthKitAutoSyncStatusCheckpointKey,
        ),
      ).toMatchObject({ updatedAt: warmed, value: 'complete' });
      const after = (await stamp()).rows[0];
      expect(after?.local).toBe(
        Number(before?.local) + (scenario === 'anchor' ? 2 : 1),
      );
      expect(after?.data_version).toBe(before?.data_version);
      if (scenario === 'unknown')
        await database.execute(
          'UPDATE healthkit_sync_checkpoints SET updated_at = updated_at',
        );
      if (scenario === 'foreign')
        physical
          .prepare('UPDATE healthkit_sync_checkpoints SET updated_at = ?')
          .run('1970-01-01');
      const retained = scenario === 'normal';
      expect(await readmit(scenario !== 'lock')).toBe(retained);
      expect(admit).toHaveBeenCalledTimes(retained ? 2 : 1);
      if (scenario !== 'foreign' && scenario !== 'lock')
        expect(onRetire).toHaveBeenCalledTimes(retained ? 0 : 1);
      media.dispose();
      material.dispose();
      workout.dispose();
      witness.dispose();
    } finally {
      physical.close();
      await fixture.close();
    }
  },
);
