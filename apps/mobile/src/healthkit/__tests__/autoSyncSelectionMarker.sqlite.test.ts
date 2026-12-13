import {
  createRecordRepository,
  runMigrations,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  refreshHealthKitAutoSyncSelection,
  runHealthKitAutoSync,
} from '../autoSync';
import {
  healthKitAutoSyncCheckpointKey,
  loadHealthKitAutoSyncStatus,
  saveHealthKitAutoSyncSelection,
} from '../autoSyncCheckpoint';
import { commitAutoSyncSelection } from '../autoSyncSelectionRevision';
import { observedAt, page } from '../commonObservations/testSyncSupport';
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

async function makeMarkerUnknown(
  database: SqlDatabase,
  repository: RecordRepository,
  selectionKey: string,
  marker: 'missing' | 'malformed',
) {
  await commitAutoSyncSelection(repository, () =>
    database.transaction(async tx => {
      if (marker === 'missing')
        await tx.execute(
          'DELETE FROM healthkit_sync_checkpoints WHERE checkpoint_key=?',
          [selectionKey],
        );
      else
        await tx.execute(
          "UPDATE healthkit_sync_checkpoints SET value='synthetic-unknown' WHERE checkpoint_key=?",
          [selectionKey],
        );
    }),
  );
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
        { feature: 'heartRate', state: 'complete' },
        ...(marker === 'disabled'
          ? []
          : [{ feature: 'steps', state: 'retryable' }]),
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

test.each(['missing', 'malformed', 'disabled'] as const)(
  'the first marker in a joined follow-up only clears the exact earlier Retry on positive disablement (%s)',
  async marker => {
    const sqlite = openSqliteTestDatabase(':memory:');
    const database = guardedNativeDatabase(sqlite.database);
    const repository = createRecordRepository(database);
    const now = () => observedAt;
    const selectionKey = healthKitAutoSyncCheckpointKey('steps');
    const cursorKey = healthKitSampleChangesCheckpointKey('steps', 'steps');
    const querySampleChanges = jest.fn(
      async (_: HealthKitSampleChangesQuery) => {
        if (marker === 'disabled')
          await saveHealthKitAutoSyncSelection(repository, [], now);
        else
          await makeMarkerUnknown(database, repository, selectionKey, marker);
        joined = refreshHealthKitAutoSyncSelection(options);
        throw new Error('synthetic first native request failed');
      },
    );
    const options = { repository, now, healthKit: { querySampleChanges } };
    let joined: ReturnType<typeof runHealthKitAutoSync> | undefined;
    try {
      await runMigrations(database);
      await saveHealthKitAutoSyncSelection(repository, ['steps'], now);
      await repository.putSyncCheckpoint({
        key: cursorKey,
        value: 'retained-anchor',
        updatedAt: now(),
      });
      const active = runHealthKitAutoSync(options);
      const settled = await active;
      expect(joined).toBe(active);
      expect(querySampleChanges).toHaveBeenCalledTimes(1);
      expect(settled).toEqual({
        status: marker === 'disabled' ? 'skipped' : 'retryable',
        attemptedFeatures: [],
      });
      expect(getHealthKitSyncProgress().features).toEqual(
        marker === 'disabled' ? [] : [{ feature: 'steps', state: 'retryable' }],
      );
      await expect(
        repository.getSyncCheckpoint(cursorKey),
      ).resolves.toMatchObject({ value: 'retained-anchor' });
    } finally {
      sqlite.close();
    }
  },
);

test.each(['fresh absent', 'malformed'] as const)(
  'an initial %s marker grants no dispatch and only a malformed record produces Retry',
  async marker => {
    const sqlite = openSqliteTestDatabase(':memory:');
    const database = guardedNativeDatabase(sqlite.database);
    const repository = createRecordRepository(database);
    const now = () => observedAt;
    const native = jest.fn(async (_: HealthKitSampleChangesQuery) => page());
    try {
      await runMigrations(database);
      if (marker === 'malformed') {
        await saveHealthKitAutoSyncSelection(repository, ['steps'], now);
        await makeMarkerUnknown(
          database,
          repository,
          healthKitAutoSyncCheckpointKey('steps'),
          'malformed',
        );
      }
      const result = await runHealthKitAutoSync({
        repository,
        now,
        healthKit: { querySampleChanges: native },
      });
      expect(result).toEqual({
        status: marker === 'fresh absent' ? 'skipped' : 'retryable',
        attemptedFeatures: [],
      });
      expect(native).not.toHaveBeenCalled();
      expect(getHealthKitSyncProgress().features).toEqual(
        marker === 'fresh absent'
          ? []
          : [{ feature: 'steps', state: 'retryable' }],
      );
    } finally {
      sqlite.close();
    }
  },
);
