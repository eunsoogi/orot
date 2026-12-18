import { stepsFixture } from '../testSupport/ordinaryAnchorRecoveryFixture';
import { DOSE_EVENT_CHECKPOINT_KEY } from '../medications/syncTypes';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createHealthKitClient } from '../client';
import { runHealthKitAutoSync } from '../autoSync';
import {
  loadHealthKitAutoSyncStatus,
  saveHealthKitAutoSyncSelection,
  type HealthKitAutoSyncFeature,
} from '../autoSyncCheckpoint';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { healthKitSample } from '../commonObservations/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { healthKitNativeMock } from '../testSupport/healthKitNativeMock';
import { getHealthKitSyncProgress } from '../syncProgress';

const repaired = [
  'restingHeartRate',
  'walkingHeartRateAverage',
  'steps',
  'bloodPressure',
  'sleep',
] as const;
const neverReplay = ['bodyMass', 'medications'] as const;
const selected: readonly HealthKitAutoSyncFeature[] = [
  'heartRate',
  ...repaired,
  ...neverReplay,
];
const key = (feature: HealthKitAutoSyncFeature) =>
  feature === 'medications'
    ? DOSE_EVENT_CHECKPOINT_KEY
    : healthKitSampleChangesCheckpointKey(feature, feature);
const nativeError = (code: string) =>
  Object.assign(new Error('Synthetic native rejection'), { code });

test('a mixed run recovers only the categories with native anchor rejection, preserving healthy peers and unproved medication scope', async () => {
  const sqlite = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(sqlite.database);
    const repository = createRecordRepository(sqlite.database);
    await saveHealthKitAutoSyncSelection(
      repository,
      selected,
      () => observedAt,
    );
    for (const feature of selected)
      await repository.putSyncCheckpoint({
        key: key(feature),
        value: 'old-' + feature,
        updatedAt: observedAt,
      });
    const native = healthKitNativeMock();
    native.querySampleChanges.mockImplementation(
      async ({ feature, cursor }) => {
        if (feature === 'heartRate')
          return {
            ...page({
              cursor: 'healthy-new',
              addedSamples: [healthKitSample('heartRate')],
            }),
          };
        if (feature === 'bodyMass') throw nativeError('HEALTHKIT_QUERY_FAILED');
        if (feature === 'medications') throw nativeError('INVALID_CURSOR');
        if (cursor !== null) throw nativeError('INVALID_CURSOR');
        return page({ cursor: 'recovered-' + feature });
      },
    );
    const updatedAt = '2026-10-05T10:02:00.000Z';
    await expect(
      runHealthKitAutoSync({
        repository,
        healthKit: createHealthKitClient(native, 'ios'),
        now: () => updatedAt,
      }),
    ).resolves.toMatchObject({ status: 'retryable' });
    expect(native.requestReadAuthorizations).not.toHaveBeenCalled();
    for (const feature of repaired) {
      expect(
        native.querySampleChanges.mock.calls
          .filter(([request]) => request.feature === feature)
          .map(([request]) => request.cursor),
      ).toEqual(['old-' + feature, null]);
      await expect(
        repository.getSyncCheckpoint(key(feature)),
      ).resolves.toMatchObject({ value: 'recovered-' + feature, updatedAt });
    }
    for (const feature of neverReplay) {
      expect(
        native.querySampleChanges.mock.calls
          .filter(([request]) => request.feature === feature)
          .map(([request]) => request.cursor),
      ).toEqual(['old-' + feature]);
      await expect(
        repository.getSyncCheckpoint(key(feature)),
      ).resolves.toMatchObject({
        value: 'old-' + feature,
        updatedAt: observedAt,
      });
    }
    const states = Object.fromEntries(
      getHealthKitSyncProgress().features.map(row => [row.feature, row.state]),
    );
    expect(states.heartRate).toBe('complete');
    expect(states.bodyMass).toBe('retryable');
    expect(states.medications).toBe('retryable');
    for (const feature of repaired) expect(states[feature]).toBe('noChange');
    expect(await repository.list('health_observation')).toHaveLength(1);
    await expect(
      loadHealthKitAutoSyncStatus(createRecordRepository(sqlite.database)),
    ).resolves.toEqual({ status: 'retryable', updatedAt });
  } finally {
    sqlite.close();
  }
});

test('a failed later replay page preserves the old durable cursor; the next bounded retry deduplicates earlier commits', async () => {
  const f = await stepsFixture();
  let fail = true;
  f.native.querySampleChanges.mockImplementation(async ({ cursor }) => {
    if (cursor === f.old.value) throw nativeError('INVALID_CURSOR');
    if (cursor === null)
      return page({
        cursor: 'page-one',
        hasMore: true,
        addedSamples: [healthKitSample('steps')],
      });
    if (fail) throw nativeError('HEALTHKIT_QUERY_FAILED');
    return page({ cursor: 'page-one' });
  });
  try {
    await expect(f.run()).resolves.toMatchObject({ status: 'retryable' });
    expect(await f.repository.getSyncCheckpoint(key('steps'))).toEqual(f.old);
    const [before] = await f.repository.list('health_observation');
    expect(before).toBeDefined();
    fail = false;
    await expect(f.run()).resolves.toMatchObject({ status: 'complete' });
    expect(
      await createRecordRepository(f.sqlite.database).getSyncCheckpoint(
        key('steps'),
      ),
    ).toEqual({ key: key('steps'), value: 'page-one', updatedAt: f.now() });
    expect(await f.repository.list('health_observation')).toEqual([before]);
    expect(
      f.native.querySampleChanges.mock.calls.map(([x]) => x.cursor),
    ).toEqual([f.old.value, null, 'page-one', f.old.value, null, 'page-one']);
  } finally {
    f.sqlite.close();
  }
});

test.each(['disabled', 'cursor replaced', 'commit rollback'] as const)(
  'rejects replayed writes if selection or exact stored position changed, or atomic commit fails: %s',
  async mode => {
    const f = await stepsFixture();
    const concurrent = { ...f.old, value: 'newer-cursor', updatedAt: f.now() };
    if (mode === 'commit rollback')
      await f.sqlite.database.execute(
        'CREATE TRIGGER reject_anchor_swap BEFORE UPDATE ON healthkit_sync_checkpoints ' +
          "WHEN NEW.value = 'replacement' BEGIN SELECT RAISE(ABORT, 'Synthetic rollback'); END;",
      );
    f.native.querySampleChanges.mockImplementation(async ({ cursor }) => {
      if (cursor === f.old.value) throw nativeError('INVALID_CURSOR');
      if (mode === 'disabled')
        await saveHealthKitAutoSyncSelection(f.repository, [], f.now);
      if (mode === 'cursor replaced')
        await f.repository.putSyncCheckpoint(concurrent);
      return page({
        cursor: 'replacement',
        addedSamples: [healthKitSample('steps')],
      });
    });
    try {
      await f.run();
      expect(await f.repository.getSyncCheckpoint(key('steps'))).toEqual(
        mode === 'cursor replaced' ? concurrent : f.old,
      );
      expect(await f.repository.list('health_observation')).toEqual([]);
      expect(
        f.native.querySampleChanges.mock.calls.map(([x]) => x.cursor),
      ).toEqual([f.old.value, null]);
    } finally {
      f.sqlite.close();
    }
  },
);
