import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import { beginAggregateSyncStatus } from '../aggregateSyncStatusOrder';
import {
  loadHealthKitAutoSyncStatus,
  saveHealthKitAutoSyncStatus,
} from '../autoSyncCheckpoint';
import { observedAt } from '../commonObservations/testSupport/sync';

test.each([false, true])(
  'a real commit before a late JS failure is acknowledged only for a live owner (retire=%s)',
  async retire => {
    await withMigratedConnection(
      openOpSqliteFileQueue(),
      async ({ database }) => {
        let live = true;
        let dispatches = 0;
        const guarded = guardedNativeDatabase(
          database,
          undefined,
          async (work, observed) => {
            dispatches++;
            await database.transaction(work);
            observed('committed');
            if (retire) live = false;
            throw new Error('Synthetic failure after commit acknowledgement');
          },
        );
        const repository = bindProtectedLocalRepositories(
          createRecordRepository(guarded),
          guarded,
          () => live,
        );
        const order = beginAggregateSyncStatus(repository);
        await expect(
          saveHealthKitAutoSyncStatus(
            repository,
            'complete',
            () => observedAt,
            () => live,
            order,
          ),
        ).resolves.toBe(retire ? 'retired' : 'committed');
        expect(dispatches).toBe(1);
        expect(order.superseded()).toBe(true);
        expect(
          await loadHealthKitAutoSyncStatus(createRecordRepository(database)),
        ).toEqual({ status: 'complete', updatedAt: observedAt });
      },
    );
  },
);
