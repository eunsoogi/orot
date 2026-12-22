import { act, render, waitFor } from '@testing-library/react-native';
import {
  createManualHistoryRepository,
  createRecordRepository,
  localConversationMemoryIdPrefix,
} from '@orot/storage';
import { deferred } from '../../../test-support/deferred';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import type { RecentMaterialReadyLease } from '../../generatedReports/certifiedRecentMaterialPage';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import {
  recentManualFill,
  recentManualTable,
} from '../recentManualCatalogIndex';
import { openInterleavableRecentSourceDatabase } from '../testSupport/interleavableRecentSourceDatabase';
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

const pause = (delay: number) =>
  new Promise<void>(resolve => setTimeout(resolve, delay));
const protectedProbe = (protectedDataAvailable: () => Promise<boolean>) => {
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable,
  } as NonNullable<ReturnType<typeof conversationExecutionNative>>);
};

async function openHistoricalNotes(count = 1) {
  const statements: string[] = [];
  const owner = openInterleavableRecentSourceDatabase(undefined, sql =>
    statements.push(sql),
  );
  const { database } = owner;
  try {
    await prepareBorrowedDatabase(database);
    let id = 0;
    const notes = createManualHistoryRepository(database, {
      clock: () => '2026-11-22T11:00:00.000Z',
      createId: () =>
        localConversationMemoryIdPrefix + String(++id).padStart(3, '0'),
    });
    for (let index = 0; index < count; index++) {
      await notes.create({
        kind: 'note',
        title: 'Synthetic note',
        details: 'Synthetic body',
        effectiveDate: { status: 'unknown' },
      });
    }
    await completeCanonicalLocalStorageSetup(
      database,
      createRecordRepository(database),
      () => true,
    );
    statements.length = 0;
    return {
      ...owner,
      statements,
      async frontier() {
        return (
          await database.execute(
            'SELECT after_id,ready FROM ' + recentManualFill,
          )
        ).rows[0];
      },
      async tally() {
        return (
          await database.execute(
            'SELECT COUNT(*) count,COUNT(DISTINCT id) unique_count FROM ' +
              recentManualTable,
          )
        ).rows[0];
      },
    };
  } catch (error) {
    owner.close();
    throw error;
  }
}

function Maintenance({ lease }: { lease: RecentMaterialReadyLease }) {
  useRecentOrdinaryIndexMaintenance(lease);
  return null;
}

test('resumes the committed frontier on the same owner after one unavailable proof', async () => {
  const owner = await openHistoricalNotes(70);
  const batches = () =>
    owner.statements.filter(
      statement =>
        statement.includes('INSERT OR REPLACE INTO ' + recentManualTable) &&
        statement.includes('json_each'),
    );
  let refused = false;
  const probe = jest.fn(async () => {
    if (!refused && batches().length === 1) {
      refused = true;
      return false;
    }
    return true;
  });
  protectedProbe(probe);
  const lease = { database: owner.database, isCurrent: () => true };
  const app = await render(<Maintenance lease={lease} />);
  try {
    await waitFor(async () => expect((await owner.frontier()).ready).toBe(1));
    expect(refused).toBe(true);
    expect(batches()).toHaveLength(2);
    expect(await owner.tally()).toEqual({ count: 70, unique_count: 70 });
  } finally {
    await app.unmount();
    owner.close();
  }
});

test('a continuously unavailable proof stops after two retries without SQLite work', async () => {
  const owner = await openHistoricalNotes();
  const probe = jest.fn(async () => false);
  protectedProbe(probe);
  const app = await render(
    <Maintenance lease={{ database: owner.database, isCurrent: () => true }} />,
  );
  try {
    await waitFor(() => expect(probe).toHaveBeenCalledTimes(3));
    await act(async () => pause(320));
    expect(probe).toHaveBeenCalledTimes(3);
    expect(owner.statements).toEqual([]);
  } finally {
    await app.unmount();
    owner.close();
  }
});

test.each(['waiting', 'probing', 'unmounted'] as const)(
  '%s retry cannot dispatch SQLite after its current maintenance scope retires',
  async timing => {
    const owner = await openHistoricalNotes();
    const pending = deferred<boolean>();
    const probe = jest.fn(() => pending.promise).mockResolvedValueOnce(false);
    protectedProbe(probe);
    let live = true;
    const app = await render(
      <Maintenance
        lease={{ database: owner.database, isCurrent: () => live }}
      />,
    );
    let mounted = true;
    try {
      const admitted = timing === 'waiting' ? 1 : 2;
      await waitFor(() => expect(probe).toHaveBeenCalledTimes(admitted));
      if (timing === 'unmounted') {
        await app.unmount();
        mounted = false;
      } else {
        live = false;
      }
      await act(async () => {
        pending.resolve(true);
        await pause(180);
      });
      expect(probe).toHaveBeenCalledTimes(admitted);
      expect(owner.statements).toEqual([]);

      if (mounted) {
        await app.rerender(
          <Maintenance
            lease={{ database: owner.database, isCurrent: () => true }}
          />,
        );
        await waitFor(async () =>
          expect((await owner.frontier()).ready).toBe(1),
        );
        expect(await owner.tally()).toEqual({ count: 1, unique_count: 1 });
      }
    } finally {
      if (mounted) await app.unmount();
      owner.close();
    }
  },
);
