import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { NativeModules } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { createReplyNotificationLedger } from '../../replyNotifications/replyNotificationLedger';
import {
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
}

test('a cold notification ledger can initialize alongside the stock typed HealthKit writer', async () => {
  const file = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(
    file.database,
    undefined,
    async (work, observe) => {
      await file.database.transaction(work);
      observe('committed');
    },
  );
  const previousDiagnostics = NativeModules.OrotProviderDiagnostics;
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = { enabled: true, report };
  const waiting = gate();
  const release = gate();
  try {
    await prepareBorrowedDatabase(owner);
    const repo = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    const ledger = createReplyNotificationLedger(owner);
    const controls: string[] = [];
    file.observeControl(query => controls.push(query));
    file.delayWorker(query => {
      if (!query.startsWith('INSERT INTO healthkit_sync_checkpoints'))
        return Promise.resolve();
      waiting.release();
      return release.wait;
    });
    const checkpoint = {
      key: 'healthkit:steps:steps',
      value: 'synthetic-anchor',
      updatedAt: '2035-01-01T00:00:00.000Z',
    };
    const wrote = commitHealthKitChanges(repo, async writer => {
      await writer.putSyncCheckpoint(checkpoint);
      return 0;
    });
    const done = Promise.allSettled([wrote]);
    await Promise.race([
      waiting.wait,
      done.then(results => {
        if (results[0]?.status === 'rejected') throw results[0].reason;
        throw new Error('Stock HealthKit write did not reach worker.');
      }),
    ]);
    const recovered = ledger.recover();
    const outcomes = Promise.allSettled([wrote, recovered]);
    release.release();
    const inspected = await outcomes;
    const settlement = await awaitIndependentReadSettlementResult(owner, 1000);
    expect({
      statuses: inspected.map(value => value.status),
      rollback: controls.includes('ROLLBACK;'),
      settlement,
      diagnostic: report.mock.calls.filter(
        args => args[0] === 'storage_settlement',
      ),
    }).toEqual({
      statuses: ['fulfilled', 'fulfilled'],
      rollback: false,
      settlement: 'settled',
      diagnostic: [],
    });
    expect(await repo.getSyncCheckpoint(checkpoint.key)).toEqual(checkpoint);
    expect(await ledger.retries()).toEqual([]);
  } finally {
    NativeModules.OrotProviderDiagnostics = previousDiagnostics;
    release.release();
    await file.close();
  }
});

test('legacy queued transactions can reenter their outer facade without blocking another database', async () => {
  const primary = openOpSqliteFileQueue();
  const secondary = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(primary.database);
  const other = guardedNativeDatabase(secondary.database);
  const firstEntered = gate();
  const firstRelease = gate();
  const workerEntered = gate();
  const workerRelease = gate();
  let ordinary: Promise<unknown> | undefined;
  let typed: Promise<unknown> | undefined;
  const labels: string[] = [];
  try {
    await prepareBorrowedDatabase(owner);
    const repo = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    primary.observeControl(query => labels.push(query));
    primary.delayWorker(query => {
      if (!query.startsWith('INSERT INTO healthkit_sync_checkpoints'))
        return Promise.resolve();
      workerEntered.release();
      return workerRelease.wait;
    });
    ordinary = owner.transaction(async () => {
      firstEntered.release();
      await firstRelease.wait;
      // Legacy only: common scoped callers must use the bound executor.
      expect((await owner.execute('SELECT 1 AS live')).rows).toEqual([
        { live: 1 },
      ]);
      labels.push('ordinary-callback-finished');
    });
    await firstEntered.wait;
    typed = commitHealthKitChanges(repo, async writer => {
      await writer.putSyncCheckpoint({
        key: 'healthkit:steps:steps',
        value: 'synthetic-owned-anchor',
        updatedAt: '2035-01-01T00:00:00.000Z',
      });
      return 0;
    });
    expect(labels).toEqual(['BEGIN TRANSACTION;']);
    firstRelease.release();
    await ordinary;
    await workerEntered.wait;
    expect(labels).toEqual([
      'BEGIN TRANSACTION;',
      'ordinary-callback-finished',
      'COMMIT;',
      'BEGIN TRANSACTION;',
    ]);
    expect((await other.execute('SELECT 9 AS isolated')).rows).toEqual([
      { isolated: 9 },
    ]);
    workerRelease.release();
    await expect(typed).resolves.toBe(0);
    expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
      'settled',
    );
    expect(labels.at(-1)).toBe('COMMIT;');
  } finally {
    firstRelease.release();
    workerRelease.release();
    await Promise.allSettled([ordinary, typed]);
    await primary.close();
    await secondary.close();
  }
});

test('a parked ordinary async statement runs before a later typed writer', async () => {
  const f = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(
    f.database,
    undefined,
    async (work, observe) => {
      await f.database.transaction(work);
      observe('committed');
    },
  );
  const started = gate();
  const release = gate();
  let first: Promise<unknown> | undefined;
  let shared: Promise<unknown> | undefined;
  let second: Promise<unknown> | undefined;
  try {
    await prepareBorrowedDatabase(owner);
    const repo = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    const order: string[] = [];
    const write = (name: string) =>
      commitHealthKitChanges(repo, async writer => {
        order.push(name);
        await writer.putSyncCheckpoint({
          key: 'healthkit:steps:steps',
          value: name,
          updatedAt: '2035-01-01T00:00:00.000Z',
        });
        if (name === 'first') {
          started.release();
          await release.wait;
        }
        return 0;
      });
    f.observeSubmit(query => {
      if (query.startsWith('SELECT 2 AS shared')) order.push('shared');
    });
    first = write('first');
    await started.wait;
    shared = owner.execute('SELECT 2 AS shared');
    second = write('second');
    expect(order).toEqual(['first']);
    release.release();
    await expect(Promise.all([first, shared, second])).resolves.toEqual([
      0,
      { rows: [{ shared: 2 }] },
      0,
    ]);
    expect(order).toEqual(['first', 'shared', 'second']);
    expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
      'settled',
    );
  } finally {
    release.release();
    await Promise.allSettled([first, shared, second]);
    await f.close();
  }
});
