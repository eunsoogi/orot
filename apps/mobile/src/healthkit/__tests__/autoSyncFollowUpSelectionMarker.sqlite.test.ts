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
import { getHealthKitSyncProgress } from '../syncProgress';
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
