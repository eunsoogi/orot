import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { runPreviouslyRequestedHealthKit } from '../../healthkit/autoSync';
import { healthKitAutoSyncCheckpointKey } from '../../healthkit/autoSyncCheckpoint';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import { readIndependentOverviewSnapshot } from '../../routes/overview/independentOverviewSnapshot';
import { readonlyOpen } from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';

const when = '2035-01-01T00:00:00.000Z';
function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { release, wait };
}

test('stock nonempty HealthKit mutation drains physical Overview reader and commits once', async () => {
  const f = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database);
  const entered = gate();
  const release = gate();
  const writerSeen = gate();
  let reading: Promise<unknown> | undefined;
  let sync: Promise<unknown> | undefined;
  let witness: ReturnType<typeof acquireIndependentReadEpoch>;
  try {
    await prepareBorrowedDatabase(owner);
    await createSymptomSummaryStorage(owner).list();
    const repository = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    await repository.transaction(async writer => {
      await writer.putSyncCheckpoint({
        key: healthKitAutoSyncCheckpointKey('steps'),
        value: 'requested',
        updatedAt: when,
      });
    });
    const order: string[] = [];
    f.observeSubmit(sql => {
      if (/health_observations/i.test(sql) && /^SELECT/i.test(sql))
        writerSeen.release();
      if (/^INSERT INTO .*health_observations/i.test(sql))
        order.push('writer-dispatched');
    });
    witness = acquireIndependentReadEpoch(owner);
    const finish = witness?.beginPhysicalReader();
    expect(finish).toBeDefined();
    const oldPublish = jest.fn();
    reading = readIndependentOverviewSnapshot(
      () => readonlyOpen(f.filename, () => order.push('reader-closed')),
      () => witness?.current() === true,
      async () => true,
      async tx => {
        await tx.execute('SELECT count(*) FROM healthkit_sync_checkpoints');
        entered.release();
        await release.wait;
        return true;
      },
      oldPublish,
      finish,
    );
    await entered.wait;
    const querySampleChanges = jest.fn(async () => ({
      availability: 'available' as const,
      status: 'completed' as const,
      readAuthorization: 'notObservable' as const,
      addedSamples: [
        healthKitSample('steps', { startDate: when, endDate: when }),
      ],
      deletedSampleIds: [],
      cursor: 'synthetic-owned-cursor',
      hasMore: false,
    }));
    sync = runPreviouslyRequestedHealthKit(
      { repository, healthKit: { querySampleChanges }, now: () => when },
      'automatic',
    );
    await writerSeen.wait;
    for (let i = 0; i < 20; i++) {
      const independent = acquireIndependentReadEpoch(owner);
      if (!independent) break;
      independent.dispose();
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    expect(await awaitIndependentReadSettlementResult(owner, 20)).toBe(
      'wait_expired',
    );
    expect(order).toEqual([]);
    release.release();
    await expect(sync).resolves.toEqual({
      status: 'complete',
      attemptedFeatures: ['steps'],
    });
    await expect(reading).resolves.toBe('discarded');
    expect(oldPublish).not.toHaveBeenCalled();
    expect(order).toEqual(['reader-closed', 'writer-dispatched']);
    expect(querySampleChanges).toHaveBeenCalledTimes(1);
    expect(
      (await repository.getSyncCheckpoint('healthkit:steps:steps'))?.value,
    ).toBe('synthetic-owned-cursor');
    expect(await repository.list('health_observation')).toHaveLength(1);
    expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
      'settled',
    );
    expect(await readCommittedRecentSourcePage(owner)).toEqual([]);
  } finally {
    release.release();
    await Promise.allSettled([reading, sync]);
    witness?.dispose();
    await f.close();
  }
});
