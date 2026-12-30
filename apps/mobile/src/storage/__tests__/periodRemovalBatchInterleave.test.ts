import * as removal from '../conversationPeriodRemoval';
import { previousPeriodNotRemoved } from '../testSupport/previousPeriodNotRemoved';
import { diverseHistoryProfileFixture } from '../../aiFeatures/integration/testSupport/diverseHistoryProfileFixture';

/** Inject after the first membership statement resolves: the original separately awaited
 * snapshots must remain visible after static SQL template reuse. */
test.each(['previous', 'templates'] as const)(
  '%s strict read rejects a newly inserted marker',
  async implementation => {
    const f = await diverseHistoryProfileFixture(1, false);
    const transaction = f.database.transaction;
    try {
      if (implementation === 'previous')
        jest
          .spyOn(removal, 'assertPeriodNotRemoved')
          .mockImplementation(previousPeriodNotRemoved);
      let injected = false;
      f.database.transaction = work =>
        transaction.call(f.database, async tx => {
          const execute = tx.execute.bind(tx);
          tx.execute = async (sql, bindings) => {
            const result = await execute(sql, bindings);
            if (!injected && sql.includes('linked_ids(id)')) {
              injected = true;
              await execute(
                "INSERT INTO agent_memory_removed_sources(source_id) VALUES ('inside')",
              );
            }
            return result;
          };
          await work(tx);
        });
      await expect(f.storage.read('turn-0')).resolves.toBeNull();
      expect(injected).toBe(true);
    } finally {
      jest.restoreAllMocks();
      f.database.transaction = transaction;
      f.close();
    }
  },
);
