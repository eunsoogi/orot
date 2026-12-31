import {
  clearInterruptedMealMenuRecognitions,
  commitMealDeletionsMarkedBefore,
} from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createReplyNotificationLedger } from '../../replyNotifications/replyNotificationLedger';
import { createReplyNotificationStorage } from '../../replyNotifications/replyNotificationStorage';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../protectedReadEpoch';

test.each([
  ['nothing to recover', false],
  ['an interrupted notification', true],
])(
  'launch cleanup with %s keeps the prepared first Overview only while no row changes',
  async (_, interrupted) => {
    await withMigratedDatabase(async ({ database }) => {
      const owner = guardedNativeDatabase(database);
      const ledger = createReplyNotificationLedger(owner);
      if (interrupted) await ledger.claim('synthetic');
      const epoch = acquireIndependentReadEpoch(owner)!;
      const retired = jest.fn();
      epoch.beforeDispatch(retired);

      await clearInterruptedMealMenuRecognitions(owner);
      await commitMealDeletionsMarkedBefore(owner, '2026-12-30T00:00:00.000Z');
      const settled = jest.fn(async () => []);
      createReplyNotificationStorage(
        { listCompletionIdentities: settled } as never,
        owner,
      );
      // Later reads queue behind the recovery on the one connection.
      for (let i = 0; i < 20; i++) await owner.execute('SELECT 1');

      expect(retired).toHaveBeenCalledTimes(interrupted ? 1 : 0);
      expect(epoch.current()).toBe(!interrupted);
      epoch.dispose();
      expect(settled).toHaveBeenCalledTimes(interrupted ? 1 : 0);
    });
  },
);
