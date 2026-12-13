import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../../healthkit/commonObservations/mapper';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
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
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';

function fixtureReceipt(
  f: ReturnType<typeof openOpSqliteFileQueue>,
  loseAfterCommit?: () => Error | undefined,
): NativeSettledTransaction {
  return async (work, observe) => {
    try {
      await f.database.transaction(work);
      const lost = loseAfterCommit?.();
      if (lost) throw lost;
      observe('committed');
    } catch (error) {
      // This host-only shim is intentionally opaque on failures, including
      // when the test loses the actual post-COMMIT acknowledgement.
      observe('unconfirmed');
      throw error;
    }
  };
}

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
  const owner = guardedNativeDatabase(
    { ...native, executeSync: write, prepareStatement: prepare, close },
    undefined,
    fixtureReceipt(f),
  );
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
  let substitute: Error | undefined;
  const owner = guardedNativeDatabase(
    f.database,
    undefined,
    fixtureReceipt(f, () => substitute),
  );
  try {
    await runMigrations(owner);
    const repository = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    const error = new Error('Synthetic post-COMMIT acknowledgement loss.');
    substitute = error;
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

test('an escaped transaction executor cannot write to the active owner', async () => {
  const f = openOpSqliteFileQueue();
  const other = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database, undefined, fixtureReceipt(f));
  try {
    await runMigrations(owner);
    await runMigrations(other.database);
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
    expect(await foreign.getSyncCheckpoint(checkpoint.key)).toBeNull();
    expect(foreign).not.toBe(local);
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

test('an already queued unawaited write drains before rollback but never authorizes recovery', async () => {
  const f = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database, undefined, fixtureReceipt(f));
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
        message: 'A database statement escaped its transaction.',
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

test.each([false, true])(
  'a delayed HealthKit record write (awaited=%s) obeys transaction ownership',
  async shouldAwait => {
    const f = openOpSqliteFileQueue();
    const owner = guardedNativeDatabase(
      f.database,
      undefined,
      fixtureReceipt(f),
    );
    const entered = gate();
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
      const sample = mapCommonObservationSample(
        'heartRate',
        healthKitSample('heartRate'),
      );
      if (sample.status !== 'mapped')
        throw new Error('Invalid synthetic sample');
      const record = toCommonObservationRecord(
        sample.observation,
        checkpoint.updatedAt,
      );
      f.delayWorker(async sql => {
        if (!sql.startsWith('INSERT INTO health_observations')) return;
        entered.release();
        await release.wait;
      });
      finished = commitHealthKitChanges(repository, async writer => {
        orphan = writer.put('health_observation', record);
        if (shouldAwait) await orphan;
        else await entered.wait;
        return 0;
      }).catch((error: unknown) => error);
      await entered.wait;
      // Keep the INSERT in progress until the callback has returned.
      await Promise.resolve();
      await Promise.resolve();
      release.release();
      await orphan;
      if (shouldAwait) {
        expect(await finished).toBe(0);
        expect(f.events.at(-1)?.event).toBe('COMMIT;');
        expect(
          await repository.get('health_observation', record.id),
        ).not.toBeNull();
      } else {
        expect(await finished).toEqual(
          expect.objectContaining({
            message: 'A database statement escaped its transaction.',
          }),
        );
        expect(f.events.at(-1)?.event).toBe('ROLLBACK;');
        expect(
          await repository.get('health_observation', record.id),
        ).toBeNull();
      }
    } finally {
      release.release();
      await Promise.allSettled([orphan, finished]);
      await f.close();
    }
  },
);
