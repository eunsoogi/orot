import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { runHealthKitAutoSync } from '../autoSync';
import {
  healthKitAutoSyncCheckpointKey,
  loadHealthKitAutoSyncStatus,
  loadHealthKitAutoSyncSelection,
  saveHealthKitAutoSyncSelection,
} from '../autoSyncCheckpoint';
import { makeMarkerUnknown } from '../testSupport/autoSyncSelectionMarkerFixture';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { getHealthKitSyncProgress } from '../syncProgress';
import type { HealthKitSampleChangesQuery } from '../types';

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>(accept => {
    resolve = accept;
  });
  return { promise, resolve };
}

test.each(['disabled', 'missing', 'malformed'] as const)(
  'only a committed disabled marker excludes a queued category (%s)',
  async marker => {
    const sqlite = openSqliteTestDatabase(':memory:');
    const database = guardedNativeDatabase(sqlite.database);
    const repository = createRecordRepository(database);
    const now = () => observedAt;
    const entered = signal();
    const release = signal();
    const selectionKey = healthKitAutoSyncCheckpointKey('steps');
    const cursorKey = healthKitSampleChangesCheckpointKey('steps', 'steps');
    const querySampleChanges = jest.fn(
      async ({ feature }: HealthKitSampleChangesQuery) => {
        if (feature === 'heartRate') {
          entered.resolve();
          await release.promise;
        }
        return page();
      },
    );
    try {
      await runMigrations(database);
      await saveHealthKitAutoSyncSelection(
        repository,
        ['heartRate', 'steps'],
        now,
      );
      await repository.putSyncCheckpoint({
        key: cursorKey,
        value: 'retained-anchor',
        updatedAt: now(),
      });
      const run = runHealthKitAutoSync({
        repository,
        now,
        healthKit: { querySampleChanges },
      });
      try {
        await entered.promise;
        if (marker === 'disabled') {
          // Use the actual stock selection writer for the positive opt-out.
          await saveHealthKitAutoSyncSelection(repository, ['heartRate'], now);
        } else {
          // Force a durable broken marker at the same coordinated write boundary.
          await makeMarkerUnknown(database, repository, selectionKey, marker);
        }
      } finally {
        release.resolve();
      }
      const result = await run;
      const settingsSelection = loadHealthKitAutoSyncSelection(repository, {
        requireKnown: true,
      });
      if (marker === 'malformed')
        await expect(settingsSelection).rejects.toThrow('selection checkpoint');
      else await expect(settingsSelection).resolves.toEqual(['heartRate']);
      expect(result).toEqual({
        status: marker === 'disabled' ? 'complete' : 'retryable',
        attemptedFeatures: ['heartRate'],
      });
      await expect(
        loadHealthKitAutoSyncStatus(repository),
      ).resolves.toMatchObject({
        status: result.status,
      });
      expect(
        querySampleChanges.mock.calls.map(([query]) => query.feature),
      ).toEqual(['heartRate']);
      expect(getHealthKitSyncProgress().features).toEqual([
        { feature: 'heartRate', state: 'noChange' },
        ...(marker === 'disabled'
          ? []
          : [{ feature: 'steps', state: 'indeterminate' }]),
      ]);
      await expect(
        repository.getSyncCheckpoint(cursorKey),
      ).resolves.toMatchObject({ value: 'retained-anchor' });
    } finally {
      sqlite.close();
    }
  },
);

test.each(['missing', 'malformed'] as const)(
  'an admitted native read keeps its new cursor while the selection becomes %s',
  async marker => {
    const sqlite = openSqliteTestDatabase(':memory:');
    const database = guardedNativeDatabase(sqlite.database);
    const repository = createRecordRepository(database);
    const now = () => observedAt;
    const selectionKey = healthKitAutoSyncCheckpointKey('steps');
    const cursorKey = healthKitSampleChangesCheckpointKey('steps', 'steps');
    const querySampleChanges = jest.fn(
      async (_request: HealthKitSampleChangesQuery) => {
        await makeMarkerUnknown(database, repository, selectionKey, marker);
        return page({ cursor: 'already-dispatched-anchor' });
      },
    );
    try {
      await runMigrations(database);
      await saveHealthKitAutoSyncSelection(repository, ['steps'], now);
      await expect(
        runHealthKitAutoSync({
          repository,
          now,
          healthKit: { querySampleChanges },
        }),
      ).resolves.toEqual({
        status: 'retryable',
        attemptedFeatures: ['steps'],
      });
      expect(querySampleChanges).toHaveBeenCalledTimes(1);
      expect(querySampleChanges.mock.calls[0]?.[0].feature).toBe('steps');
      expect(getHealthKitSyncProgress().features).toEqual([
        { feature: 'steps', state: 'retryable' },
      ]);
      await expect(
        repository.getSyncCheckpoint(cursorKey),
      ).resolves.toMatchObject({ value: 'already-dispatched-anchor' });
    } finally {
      sqlite.close();
    }
  },
);
