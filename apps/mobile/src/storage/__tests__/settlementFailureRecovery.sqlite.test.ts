import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';

/** #3150: one unconfirmed native settlement used to refuse every independent
 * read (At a Glance's saved reports included) until the app restarted. The
 * next write on the same connection that commits with an exact native
 * receipt clears it. A read alone never does, nor a rollback or a later
 * unconfirmed write. */
test.each(['committed', 'rolled_back', 'unconfirmed'] as const)(
  'a later write settled as %s decides whether independent reads admit again',
  async later => {
    const f = openOpSqliteFileQueue();
    let next: 'committed' | 'rolled_back' | 'unconfirmed' = 'unconfirmed';
    const transaction: NativeSettledTransaction = async (work, observe) => {
      const outcome = next;
      try {
        await f.database.transaction(work);
        if (outcome !== 'unconfirmed') observe('committed');
      } catch (failure) {
        if (outcome !== 'unconfirmed') observe('rolled_back');
        throw failure;
      }
    };
    const owner = guardedNativeDatabase(f.database, undefined, transaction);
    try {
      await owner.execute('CREATE TABLE synthetic (value INT)');
      // The first write's native receipt is missing: ambiguous.
      await expect(
        owner.transaction(async tx => {
          await tx.execute('INSERT INTO synthetic VALUES (1)');
        }),
      ).rejects.toThrow();
      expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
        'settlement_failed',
      );
      // Reads alone never authorize recovery.
      await owner.execute('SELECT value FROM synthetic');
      expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
        'settlement_failed',
      );
      expect(acquireIndependentReadEpoch(owner)).toBeUndefined();
      next = later;
      const write = owner.transaction(async tx => {
        await tx.execute('INSERT INTO synthetic VALUES (2)');
        if (later === 'rolled_back') throw new Error('Synthetic rollback');
      });
      if (later === 'committed') await write;
      else await expect(write).rejects.toThrow();
      // Only an exact commit proves it; a rollback never authorizes recovery.
      const recovered = later === 'committed';
      expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
        recovered ? 'settled' : 'settlement_failed',
      );
      const epoch = acquireIndependentReadEpoch(owner);
      expect(Boolean(epoch)).toBe(recovered);
      epoch?.dispose();
    } finally {
      await f.close();
    }
  },
);
