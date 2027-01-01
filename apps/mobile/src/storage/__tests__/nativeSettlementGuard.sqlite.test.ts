import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import {
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';

test.each([true, false])(
  'protected reads depend on the common outcome receipt after a real rollback (%s)',
  async confirmed => {
    const f = openOpSqliteFileQueue();
    const error = new Error('A synthetic callback requested rollback.');
    // Host transport shim: real SQL and rollback, simulated delivery of the
    // result. Native worker/runtime tests verify receipt production separately.
    const transaction: NativeSettledTransaction = async (work, observe) => {
      try {
        await f.database.transaction(work);
        observe('committed');
      } catch (failure) {
        if (confirmed) observe('rolled_back');
        throw failure;
      }
    };
    const owner = guardedNativeDatabase(f.database, undefined, transaction);
    try {
      await owner.execute('CREATE TABLE synthetic (value INT)');
      await expect(
        owner.transaction(async tx => {
          await tx.execute('INSERT INTO synthetic VALUES (1)');
          throw error;
        }),
      ).rejects.toBe(error);
      await expect(
        owner.execute('SELECT value FROM synthetic'),
      ).resolves.toMatchObject({
        rows: [],
      });
      expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
        confirmed ? 'settled' : 'settlement_failed',
      );
    } finally {
      await f.close();
    }
  },
);

test.each([
  'committed',
  'callback-error',
  'rolled_back',
  'unconfirmed',
] as const)(
  'the completed callback and exact %s receipt distinguish a delayed rejection',
  async mode => {
    const f = openOpSqliteFileQueue();
    const rejection = new Error('Synthetic native completion rejection.');
    const callbackError = new Error(
      'Synthetic callback failure after explicit commit.',
    );
    let actual: 'committed' | 'rolled_back' | undefined;
    f.observeControl(query => {
      if (query.startsWith('COMMIT')) actual = 'committed';
      if (query.startsWith('ROLLBACK')) actual = 'rolled_back';
    });
    const transport: NativeSettledTransaction = async (work, observe) => {
      try {
        await f.database.transaction(work);
      } catch (error) {
        if (actual) observe(actual);
        throw error;
      }
      if (mode !== 'unconfirmed' && actual) observe(actual);
      throw rejection;
    };
    const owner = guardedNativeDatabase(f.database, undefined, transport);
    try {
      await owner.execute('CREATE TABLE synthetic (value INT)');
      const write = owner.transaction(async tx => {
        await tx.execute('INSERT INTO synthetic VALUES (1)');
        if (mode === 'callback-error') {
          tx.commit();
          throw callbackError;
        }
        if (mode === 'rolled_back') tx.rollback();
      });
      if (mode === 'committed') await expect(write).resolves.toBeUndefined();
      else
        await expect(write).rejects.toBe(
          mode === 'callback-error' ? callbackError : rejection,
        );
      expect(actual).toBe(mode === 'rolled_back' ? 'rolled_back' : 'committed');
      expect(await owner.execute('SELECT value FROM synthetic')).toMatchObject({
        rows: mode === 'rolled_back' ? [] : [{ value: 1 }],
      });
      expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
        mode === 'unconfirmed' ? 'settlement_failed' : 'settled',
      );
    } finally {
      await f.close();
    }
  },
);
