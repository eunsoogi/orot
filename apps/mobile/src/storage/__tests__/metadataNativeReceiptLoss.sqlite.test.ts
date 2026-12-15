import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import {
  bindProtectedLocalRepositories,
  tryAdvanceStepAnchor,
} from '../workoutStepAnchorContract';

const when = '2035-01-01T00:00:00.000Z';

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
    await prepareBorrowedDatabase(owner);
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
