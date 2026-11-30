import type { DB } from '@op-engineering/op-sqlite';
import {
  createRecordRepository,
  runMigrations,
  type RecordWriter,
} from '@orot/storage';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';
import { ownedHealthKitRecordTransaction } from '../ownedHealthKitRecordTransaction';

const checkpoint = {
  key: 'healthkit:steps:steps',
  value: 'synthetic-checkpoint',
  updatedAt: '2035-01-01T00:00:00.000Z',
};
function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { release, wait };
}

test('synchronous mutation, prepare, and close veto before native dispatch', async () => {
  const f = openOpSqliteFileQueue();
  const native = f.database as unknown as DB;
  const write = jest.fn(native.executeSync.bind(native));
  const prepare = jest.fn();
  const close = jest.fn();
  const owner = guardedNativeDatabase({
    ...native,
    executeSync: write,
    prepareStatement: prepare,
    close,
  });
  const entered = gate();
  const afterForeign = gate();
  let stock: Promise<unknown> | undefined;
  try {
    await runMigrations(owner);
    const repository = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    stock = commitHealthKitChanges(repository, async writer => {
      await writer.putSyncCheckpoint(checkpoint);
      entered.release();
      await afterForeign.wait;
      return 0;
    });
    await entered.wait;
    expect(() =>
      owner.executeSync('UPDATE healthkit_sync_checkpoints SET value = ?', [
        'foreign',
      ]),
    ).toThrow('Synchronous database control');
    expect(() => owner.prepareStatement('SELECT 1')).toThrow(
      'Synchronous database control',
    );
    expect(() => owner.close()).toThrow('Synchronous database control');
    for (const inhibited of [write, prepare, close])
      expect(inhibited).not.toHaveBeenCalled();
    afterForeign.release();
    await expect(stock).resolves.toBe(0);
    expect((await repository.getSyncCheckpoint(checkpoint.key))?.value).toBe(
      checkpoint.value,
    );
    expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
      'settled',
    );
    expect(owner.executeSync('SELECT 7 AS result').rows).toEqual([
      { result: 7 },
    ]);
    expect(write).toHaveBeenCalledTimes(1);
  } finally {
    afterForeign.release();
    await stock;
    await f.close();
  }
});

test('a lost acknowledgement after an actual commit cannot authorize the writer', async () => {
  const f = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database);
  try {
    await runMigrations(owner);
    const repository = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    const error = new Error('Synthetic post-COMMIT acknowledgement loss.');
    f.observeControl(query => {
      if (query === 'COMMIT;') throw error;
    });
    await expect(
      commitHealthKitChanges(repository, async writer => {
        await writer.putSyncCheckpoint(checkpoint);
        return 0;
      }),
    ).rejects.toBe(error);
    expect((await repository.getSyncCheckpoint(checkpoint.key))?.value).toBe(
      checkpoint.value,
    );
    expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
      'settlement_failed',
    );
  } finally {
    await f.close();
  }
});

test('an escaped typed writer and a foreign repository are not admitted', async () => {
  const f = openOpSqliteFileQueue();
  const other = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database);
  try {
    await runMigrations(owner);
    const local = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    const foreign = bindProtectedLocalRepositories(
      createRecordRepository(other.database),
      owner,
      () => true,
    );
    expect(ownedHealthKitRecordTransaction(foreign)).toBeUndefined();
    let escaped: RecordWriter | undefined;
    await expect(
      commitHealthKitChanges(local, async writer => {
        escaped = writer;
        return 0;
      }),
    ).resolves.toBe(0);
    await expect(escaped?.putSyncCheckpoint(checkpoint)).rejects.toThrow(
      'ended',
    );
    expect(await local.getSyncCheckpoint(checkpoint.key)).toBeNull();
    expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
      'settled',
    );
  } finally {
    await other.close();
    await f.close();
  }
});

test('an already queued unawaited typed write drains before rollback but never authorizes recovery', async () => {
  const f = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database);
  const worker = gate();
  const release = gate();
  let orphan: Promise<unknown> | undefined;
  let finished: Promise<unknown> | undefined;
  try {
    await runMigrations(owner);
    const repository = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    const past = f.events.length;
    f.delayWorker(async sql => {
      if (!sql.startsWith('INSERT INTO healthkit_sync_checkpoints')) return;
      worker.release();
      await release.wait;
    });
    finished = commitHealthKitChanges(repository, async writer => {
      orphan = writer
        .putSyncCheckpoint(checkpoint)
        .catch((error: unknown) => error);
      return 0;
    }).catch((error: unknown) => error);
    await worker.wait;
    expect(await awaitIndependentReadSettlementResult(owner, 15)).toBe(
      'wait_expired',
    );
    expect(f.events.slice(past).map(row => row.event)).toEqual([
      'BEGIN TRANSACTION;',
    ]);
    release.release();
    await orphan;
    expect(await finished).toEqual(
      expect.objectContaining({
        message: 'HealthKit writer changed during its transaction.',
      }),
    );
    expect(f.events.at(-1)?.event).toBe('ROLLBACK;');
    expect(await repository.getSyncCheckpoint(checkpoint.key)).toBeNull();
    expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
      'settlement_failed',
    );
  } finally {
    release.release();
    await Promise.allSettled([orphan, finished]);
    await f.close();
  }
});
