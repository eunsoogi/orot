import { render, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  recordSql,
  saveTurn,
  seed,
} from '../../aiFeatures/integration/testSupport/listedHistoryFixture';
import type { RecentMaterialReadyLease } from '../../generatedReports/certifiedRecentMaterialPage';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { listConversationSessionPage } from '../conversationSessionPages';
import { pendingCount } from '../testSupport/sessionListFixture';
import { useRecentOrdinaryIndexMaintenance } from '../useRecentOrdinaryIndexMaintenance';

// Use Metro's real lazy implementation through the existing Jest adapter.
jest.mock('../useRecentOrdinaryIndexMaintenance', () =>
  (
    require('../../../test-support/loadLocalEntryPoint') as typeof import('../../../test-support/loadLocalEntryPoint')
  ).loadLocalEntryPoint('src/storage/useRecentOrdinaryIndexMaintenance', {
    timers: true,
  }),
);
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

function Maintenance({ lease }: { lease: RecentMaterialReadyLease }) {
  useRecentOrdinaryIndexMaintenance(lease);
  return null;
}

test('background maintenance returns used conversations to the History index, then writes nothing', async () => {
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
  } as NonNullable<ReturnType<typeof conversationExecutionNative>>);
  await withMigratedDatabase(async ({ database }) => {
    const storage = await seed(database, 70);
    await completeCanonicalLocalStorageSetup(
      database,
      createRecordRepository(database),
      () => true,
    );
    await saveTurn(storage, 'saved-0003', 'used-again', 500, 'used again');
    const listed = await listConversationSessionPage(database);
    expect(listed.items[0]!.id).toBe('saved-0003');
    expect(await pendingCount(database)).toBeGreaterThan(0);

    const lease = () => ({ database, isCurrent: () => true });
    const app = await render(<Maintenance lease={lease()} />);
    const { sql, restore } = recordSql(database);
    try {
      await waitFor(async () => expect(await pendingCount(database)).toBe(0));
      expect(await listConversationSessionPage(database)).toEqual(listed);
      // The next foreground pass finds every conversation settled.
      sql.length = 0;
      await app.rerender(<Maintenance lease={lease()} />);
      await waitFor(() =>
        expect(
          sql.some(query =>
            query.startsWith(
              'SELECT session_id FROM conversation_session_list_pending',
            ),
          ),
        ).toBe(true),
      );
      expect(sql.filter(query => !/^\s*SELECT/iu.test(query))).toEqual([]);
    } finally {
      restore();
      await app.unmount();
    }
  });
});
