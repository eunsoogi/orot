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
