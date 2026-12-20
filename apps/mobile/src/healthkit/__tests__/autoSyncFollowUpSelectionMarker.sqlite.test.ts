import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  refreshHealthKitAutoSyncSelection,
  runHealthKitAutoSync,
} from '../autoSync';
import {
  healthKitAutoSyncCheckpointKey,
  saveHealthKitAutoSyncSelection,
} from '../autoSyncCheckpoint';
import { makeMarkerUnknown } from '../testSupport/autoSyncSelectionMarkerFixture';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import {
  getHealthKitSyncProgress,
  subscribeHealthKitSyncProgress,
} from '../syncProgress';
import type { HealthKitSampleChangesQuery } from '../types';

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
    const followUpStates: (string | undefined)[] = [];
    const stop = subscribeHealthKitSyncProgress((progress, event) => {
      if (event.type === 'passStarted' && event.followUp)
        followUpStates.push(
          progress.features.find(row => row.feature === 'steps')?.state,
        );
    });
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
      expect(followUpStates).toEqual([
        marker === 'disabled' ? undefined : 'retryable',
      ]);
      await expect(
        repository.getSyncCheckpoint(cursorKey),
      ).resolves.toMatchObject({ value: 'retained-anchor' });
    } finally {
      stop();
      sqlite.close();
    }
  },
);

test.each(['fresh absent', 'malformed'] as const)(
  'an initial %s marker grants no dispatch or fabricated HealthKit outcome',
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
          : [{ feature: 'steps', state: 'indeterminate' }],
      );
      expect(getHealthKitSyncProgress().failedCount).toBe(0);
    } finally {
      sqlite.close();
    }
  },
);
