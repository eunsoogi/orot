import { createRecordRepository, runMigrations } from '@orot/storage';
import { runPreviouslyRequestedHealthKit } from '../../healthkit/autoSync';
import { healthKitAutoSyncCheckpointKey } from '../../healthkit/autoSyncCheckpoint';
import { readIndependentOverviewSnapshot } from '../../routes/overview/independentOverviewSnapshot';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import {
  bindProtectedLocalRepositories,
  tryAdvanceStepAnchor,
} from '../workoutStepAnchorContract';

import { readonlyOpen } from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
const when = '2035-01-01T00:00:00.000Z';
const gate = () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
};

test.each([
  'default rollback journal',
  'WAL control',
  'no concurrent reader',
] as const)(
  'stock cold HealthKit empty cursor overlapping actual separate Overview reader: %s',
  async mode => {
    const f = openOpSqliteFileQueue();
    const nativeRejections: unknown[] = [];
    const completedRollbacks: string[] = [];
    let blockedMetadataWrites = 0;
    const owner = guardedNativeDatabase(
      f.database,
      undefined,
      async (work, observe) => {
        // Delivery is simulated; the rollback receipt depends on actual
        // completed SQLite ROLLBACK on this fixture's serialized owner.
        const before = completedRollbacks.length;
        try {
          await f.database.transaction(work);
          observe('committed');
        } catch (error) {
          nativeRejections.push(error);
          if (completedRollbacks.length === before + 1) observe('rolled_back');
          throw error;
        }
      },
    );
    f.observeControl(query => {
      if (query === 'ROLLBACK;') completedRollbacks.push(query);
    });
    f.observeSubmit(query => {
      if (query.includes('RETURNING 1 AS advanced')) blockedMetadataWrites++;
    });
    let reading: Promise<unknown> | undefined;
    let epoch: ReturnType<typeof acquireIndependentReadEpoch>;
    const readerHeld = gate();
    const releaseReader = gate();
    try {
      await runMigrations(owner);
      await createSymptomSummaryStorage(owner).list();
      if (mode === 'WAL control')
        await owner.execute('PRAGMA journal_mode = WAL');
      expect((await owner.execute('PRAGMA journal_mode')).rows).toEqual([
        { journal_mode: mode === 'WAL control' ? 'wal' : 'delete' },
      ]);
      const repo = bindProtectedLocalRepositories(
        createRecordRepository(owner),
        owner,
        () => true,
      );
      await repo.transaction(async tx => {
        await tx.put('source_record', {
          id: 'synthetic-import',
          sourceKind: 'medical_document',
          ingestedAt: when,
          title: 'Synthetic file',
          provenance: { origin: 'imported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
        });
        await tx.putSyncCheckpoint({
          key: healthKitAutoSyncCheckpointKey('steps'),
          value: 'requested',
          updatedAt: when,
        });
      });
      expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
        'settled',
      );
      const afterSetup = f.events.length;
      if (mode !== 'no concurrent reader') {
        epoch = acquireIndependentReadEpoch(owner);
        expect(epoch).toBeDefined();
        reading = readIndependentOverviewSnapshot(
          () => readonlyOpen(f.filename, () => {}),
          () => epoch?.current() === true,
          async () => true,
          async tx => {
            await tx.execute('SELECT count(*) FROM healthkit_sync_checkpoints');
            readerHeld.release();
            await releaseReader.wait;
            return true;
          },
          jest.fn(),
        );
        await Promise.race([
          readerHeld.wait,
          reading.then(() => {
            throw new Error('reader did not hold actual SQL');
          }),
        ]);
      }
      const querySampleChanges = jest.fn(async () => ({
        availability: 'available' as const,
        status: 'completed' as const,
        readAuthorization: 'notObservable' as const,
        addedSamples: [],
        deletedSampleIds: [],
        cursor: 'synthetic-empty-advance',
        hasMore: false,
      }));
      const result = await runPreviouslyRequestedHealthKit(
        {
          repository: repo,
          healthKit: { querySampleChanges },
          now: () => when,
        },
        'automatic',
      );
      expect(querySampleChanges).toHaveBeenCalledTimes(1);
      expect(result.attemptedFeatures).toEqual(['steps']);
      const controls = f.events.slice(afterSetup).map(entry => entry.event);
      expect(controls).toContain('COMMIT;');
      const checkpoint = await repo.getSyncCheckpoint('healthkit:steps:steps');
      if (mode === 'default rollback journal') {
        expect(controls).toContain('ROLLBACK;');
        expect(completedRollbacks).toHaveLength(nativeRejections.length);
        expect(nativeRejections.length).toBeGreaterThan(0);
        for (const error of nativeRejections)
          expect(error).toEqual(
            expect.objectContaining({
              message: expect.stringContaining('database is locked'),
            }),
          );
        expect(checkpoint).toBeNull();
        expect(result.status).toBe('retryable');
        expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
          'settled',
        );
        expect(blockedMetadataWrites).toBe(2); // one cursor and one status, no replay
        releaseReader.release();
        await reading;
        expect(epoch?.current()).toBe(false);
        const next = acquireIndependentReadEpoch(owner);
        expect(next?.current()).toBe(true);
        const publish = jest.fn();
        try {
          await expect(
            readIndependentOverviewSnapshot(
              () => readonlyOpen(f.filename, () => {}),
              () => next?.current() === true,
              async () => true,
              async tx =>
                (
                  await tx.execute(
                    'SELECT count(*) AS current FROM health_context_generation',
                  )
                ).rows,
              publish,
            ),
          ).resolves.toBe('published');
          expect(publish).toHaveBeenCalledWith([{ current: 1 }]);
        } finally {
          next?.dispose();
        }
        const records = await readCommittedRecentSourcePage(
          owner,
          undefined,
          new AbortController().signal,
          async () => true,
        );
        expect(records.map(row => row.id)).toEqual(['synthetic-import']);
      } else {
        expect(controls).not.toContain('ROLLBACK;');
        expect(nativeRejections).toEqual([]);
        expect(checkpoint?.value).toBe('synthetic-empty-advance');
        expect(result.status).toBe('complete');
        expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
          'settled',
        );
      }
    } finally {
      releaseReader.release();
      await reading;
      epoch?.dispose();
      await f.close();
    }
  },
);

test('an ambiguous error after native commit preserves the original failure and sticky guard', async () => {
  const f = openOpSqliteFileQueue();
  let lost: Error | undefined;
  let completedRollback = false;
  const owner = guardedNativeDatabase(
    f.database,
    undefined,
    async (work, observe) => {
      try {
        await f.database.transaction(work);
        observe('committed');
      } catch (error) {
        if (completedRollback) observe('rolled_back');
        // The fixture's legacy driver can replace the original commit error
        // with its failed cleanup error. Model the common ABI preserving the
        // original error, not a positive terminal receipt.
        throw lost ?? error;
      }
    },
  );
  try {
    await runMigrations(owner);
    const repository = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    const failure = new Error('Synthetic post-COMMIT signal lost.');
    f.observeControl(query => {
      if (query === 'ROLLBACK;') completedRollback = true;
      if (query === 'COMMIT;') {
        lost = failure;
        throw failure;
      }
    });
    const advance = tryAdvanceStepAnchor(
      repository,
      null,
      'exact-test-cursor',
      () => when,
    );
    if (!advance) throw Error('Missing synthetic owned writer.');
    await expect(advance()).rejects.toBe(failure);
    // COMMIT actually applied; a failed/no-active ROLLBACK is not evidence.
    expect(
      (await repository.getSyncCheckpoint('healthkit:steps:steps'))?.value,
    ).toBe('exact-test-cursor');
    expect(f.events.some(entry => entry.event === 'ROLLBACK;')).toBe(true);
    expect(completedRollback).toBe(false);
    expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
      'settlement_failed',
    );
    expect(acquireIndependentReadEpoch(owner)).toBeUndefined();
  } finally {
    await f.close();
  }
});
