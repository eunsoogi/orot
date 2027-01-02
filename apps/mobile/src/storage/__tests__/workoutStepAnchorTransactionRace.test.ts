import { gate } from '../../../test-support/deferred';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openSynchronousSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  acquireIndependentReadEpoch,
  acquireWorkoutReadEpoch,
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import {
  bindProtectedLocalRepositories,
  tryAdvanceEmptyWorkoutAnchor,
  tryAdvanceStepAnchor,
} from '../workoutStepAnchorContract';

test.each(['queued-before-begin', 'arrived-during-proof'] as const)(
  'unconfirmed native rollback preserves the queued foreign-write fence (%s)',
  async timing => {
    const f = openOpSqliteFileQueue();
    const schemaHeld = gate();
    const directHeld = gate();
    const directEntered = gate();
    const schemaEntered = gate();
    const callbackError = new Error('schema proof could not complete');
    const lostReceipt = new Error('unconfirmed native rollback');
    const receipts: string[] = [];
    let blockHandoff = false;
    const settlementTransport: NativeSettledTransaction = (work, observe) =>
      f.database.transactionWithSettlement(
        tx =>
          work({
            ...tx,
            async execute(query, bindings) {
              const result = await tx.execute(query, bindings);
              if (
                blockHandoff &&
                query.startsWith('SELECT sql FROM main.sqlite_schema')
              ) {
                schemaEntered.release();
                await schemaHeld.wait;
                throw callbackError;
              }
              return result;
            },
          }),
        receipt => {
          if (blockHandoff) receipts.push(receipt);
          observe(receipt);
        },
      );
    const owner = guardedNativeDatabase(
      f.database,
      undefined,
      settlementTransport,
    );
    const sql = 'UPDATE synthetic_source SET revision = 1';
    const seen: string[] = [];
    const order: string[] = [];
    let foreign: Promise<unknown> | undefined;
    let scoped: Promise<unknown> | undefined;
    let reader:
      ReturnType<typeof openSynchronousSqliteTestDatabase> | undefined;
    const revision = () =>
      reader!.prepare('SELECT revision FROM synthetic_source').all()[0]
        ?.revision;
    try {
      await prepareBorrowedDatabase(owner);
      await owner.execute('CREATE TABLE synthetic_source (revision INTEGER)');
      await owner.execute('INSERT INTO synthetic_source VALUES (0)');
      reader = openSynchronousSqliteTestDatabase(f.filename);
      const records = bindProtectedLocalRepositories(
        createRecordRepository(owner),
        owner,
        () => true,
      );
      f.observeSubmit(query => {
        seen.push(query);
        if (query === sql) order.push('foreign-submitted');
      });
      f.observeControl(query => {
        if (query.startsWith('BEGIN')) order.push('native-begin');
        if (query === 'ROLLBACK;') {
          order.push('physical-rollback');
          // The real synthetic SQLite rollback occurred, but JS lost its receipt.
          throw lostReceipt;
        }
      });
      f.delayWorker(async query => {
        if (query === sql && timing === 'queued-before-begin') {
          directEntered.release();
          await directHeld.wait;
        }
      });
      blockHandoff = true;
      if (timing === 'queued-before-begin') {
        foreign = owner.execute(sql);
        await directEntered.wait;
      }
      const advance = tryAdvanceStepAnchor(
        records,
        null,
        'private-synthetic-cursor',
        () => '2035-01-01T00:00:00.000Z',
      )!;
      scoped = advance().catch((error: unknown) => error);
      if (timing === 'queued-before-begin') {
        expect(order).toEqual(['foreign-submitted']);
        expect(revision()).toBe(0);
        directHeld.release();
        await foreign;
      }
      await schemaEntered.wait;
      if (timing === 'arrived-during-proof') {
        foreign = owner.execute(sql);
        // The exclusive native proof keeps the later direct write parked.
        expect(order).toEqual(['native-begin']);
        expect(revision()).toBe(0);
      } else {
        expect(order).toEqual(['foreign-submitted', 'native-begin']);
        expect(revision()).toBe(1);
      }
      expect(acquireWorkoutReadEpoch(owner)).toBeUndefined();
      expect(acquireIndependentReadEpoch(owner)).toBeUndefined();
      const settlement = awaitIndependentReadSettlementResult(owner, 1000);
      schemaHeld.release();
      expect(await scoped).toBe(callbackError);
      await foreign;
      expect(receipts).toEqual(['unconfirmed']);
      await expect(settlement).resolves.toBe('settlement_failed');
      expect(order).toEqual(
        timing === 'queued-before-begin'
          ? ['foreign-submitted', 'native-begin', 'physical-rollback']
          : ['native-begin', 'physical-rollback', 'foreign-submitted'],
      );
      expect(f.events.some(event => event.event === 'ROLLBACK;')).toBe(true);
      // A foreign write never joins the scoped rollback; it commits on its own.
      expect(revision()).toBe(1);
      expect(
        seen.some(query =>
          query.startsWith('INSERT INTO main.healthkit_sync_checkpoints'),
        ),
      ).toBe(false);
      expect(acquireWorkoutReadEpoch(owner)).toBeUndefined();
      expect(acquireIndependentReadEpoch(owner)).toBeUndefined();
    } finally {
      directHeld.release();
      schemaHeld.release();
      await Promise.allSettled([foreign, scoped]);
      reader?.close();
      await f.close();
    }
  },
);

test('an observer retired after the metadata SQL rolls back before native commit', async () => {
  const f = openOpSqliteFileQueue();
  let current = true;
  const owner = guardedNativeDatabase({
    ...f.database,
    transaction(callback: Parameters<typeof f.database.transaction>[0]) {
      return f.database.transaction(tx =>
        callback({
          ...tx,
          async execute(query, bindings) {
            const result = await tx.execute(query, bindings);
            if (query.includes('RETURNING 1 AS advanced')) current = false;
            return result;
          },
        }),
      );
    },
  });
  try {
    await prepareBorrowedDatabase(owner);
    const records = bindProtectedLocalRepositories(
      createRecordRepository(owner),
      owner,
      () => true,
    );
    const witness = acquireWorkoutReadEpoch(owner);
    const advance = tryAdvanceEmptyWorkoutAnchor(
      records,
      null,
      'retired-workout-anchor',
      () => '2035-01-01T00:00:00.000Z',
      () => current,
    )!;
    await expect(advance()).rejects.toThrow('metadata owner expired');
    expect(
      await records.getSyncCheckpoint('healthkit:workouts:workouts'),
    ).toBeNull();
    expect(f.events.at(-1)?.event).toBe('ROLLBACK;');
    expect(witness?.current()).toBe(true);
    witness?.dispose();
  } finally {
    await f.close();
  }
});
