import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockDocumentReader';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { rewindBeforeMemoryMetadata } from '../../../../../packages/storage/__tests__/historicalMigrationSupport';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { loadRecentSourceMaterial } from '../recentSourceReader';
import {
  holdRecentTestPage,
  pendingVisitReports,
  recentRouteProps,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));
jest.mock('../recentSourceReader', () => ({
  loadRecentSourceMaterial: jest.fn(),
}));

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    currentPhase: () => 'active',
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  jest
    .mocked(loadRecentMaterial)
    .mockResolvedValue(pendingVisitReports().slice(0, 1));
});

async function seedFile(
  f: ReturnType<typeof openInterleavableRecentSourceDatabase>,
) {
  await prepareBorrowedDatabase(f.database);
  await createRecordRepository(f.database).put('source_record', {
    id: 'previous-file',
    sourceKind: 'medical_document',
    ingestedAt: '2026-11-22T09:31:00.000Z',
    title: 'Synthetic carried-forward file',
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  });
  jest
    .mocked(loadRecentSourceMaterial)
    .mockClear()
    .mockImplementation(async (before, options) => {
      const rows = await readCommittedRecentSourcePage(
        f.database,
        before && { id: before.key, createdAt: before.createdAt },
        options?.signal,
        options?.canRetry,
      );
      return rows.map(row => ({ ...row, key: row.id }));
    });
}

function mountRecords() {
  return renderRecords(
    createNavigationController<AppNavigationRoute>('root'),
    { ...recentRouteProps(), documentImportService: undefined },
    true,
  );
}

test('first Records entry after v17 upgrade shows both committed first pages without an error flash during direct startup contention', async () => {
  const entered = holdRecentTestPage<void>();
  const startup = holdRecentTestPage<void>();
  const f = openInterleavableRecentSourceDatabase(query => {
    if (query !== 'PRAGMA temp_store = MEMORY') return;
    entered.resolve();
    return startup.promise;
  });
  let operation: Promise<unknown> | undefined;
  let mounted: Awaited<ReturnType<typeof mountRecords>> | undefined;
  try {
    await seedFile(f);
    // Model the installed v17 artifact's storage state without removing retained data.
    await f.database.execute('DROP INDEX source_records_recent_page_idx');
    await rewindBeforeMemoryMetadata(f.database, 17);
    await prepareBorrowedDatabase(f.database);
    operation = f.database.execute('PRAGMA temp_store = MEMORY');
    await entered.promise;
    mounted = await mountRecords();
    await waitFor(() => expect(loadRecentMaterial).toHaveBeenCalled());
    await act(async () => {
      await new Promise<void>(resolve => setImmediate(resolve));
      await new Promise<void>(resolve => setImmediate(resolve));
    });
    // Display admission no longer holds the saved report behind the writer.
    expect(
      await screen.findByTestId('records-recent-source-visit:30'),
    ).toBeTruthy();
    expect(screen.queryByTestId('records-recent-sources-error')).toBeNull();
    expect(screen.queryByTestId('records-recent-sources-retry')).toBeNull();
    // The held direct startup PRAGMA neither defers nor fails the media page.
    expect(
      await screen.findByText('Synthetic carried-forward file'),
    ).toBeTruthy();
    // Keep the same startup writer held beyond the old one-second failure edge.
    await act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 1_150));
    });
    expect(screen.queryByTestId('records-recent-sources-retry')).toBeNull();
    expect(screen.queryByTestId('records-recent-sources-error')).toBeNull();
    await act(async () => {
      startup.resolve();
      await operation;
    });
    expect(
      await screen.findByText('Synthetic carried-forward file'),
    ).toBeTruthy();
    expect(screen.getByTestId('records-recent-source-visit:30')).toBeTruthy();
    expect(screen.queryByTestId('records-recent-sources-error')).toBeNull();
    expect(screen.queryByTestId('records-recent-sources-loading')).toBeNull();
  } finally {
    startup.resolve();
    await operation?.catch(() => undefined);
    await mounted?.unmount();
    f.close();
  }
});

test('an indexed source failure keeps the verified report visible and offers a source retry', async () => {
  const f = openInterleavableRecentSourceDatabase();
  let mounted: Awaited<ReturnType<typeof mountRecords>> | undefined;
  try {
    await seedFile(f);
    await f.database.execute('DROP INDEX source_records_recent_page_idx');
    mounted = await mountRecords();
    expect(
      await screen.findByTestId('records-recent-source-visit:30'),
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByTestId('records-recent-sources-loading')).toBeNull();
    });
    expect(screen.queryByTestId('records-recent-partial')).toBeNull();
    expect(screen.queryByTestId('records-recent-partial-retry')).toBeNull();
    expect(
      await screen.findByTestId('records-recent-sources-error'),
    ).toBeVisible();
    const retry = screen.getByTestId('records-recent-sources-retry');
    expect(retry).toBeEnabled();
    expect(screen.queryByText('Synthetic carried-forward file')).toBeNull();
    expect(loadRecentSourceMaterial).toHaveBeenCalledTimes(1);
    await fireEvent.press(retry);
    await waitFor(() =>
      expect(loadRecentSourceMaterial).toHaveBeenCalledTimes(2),
    );
    expect(screen.getByTestId('records-recent-source-visit:30')).toBeVisible();
    expect(screen.queryByText('Synthetic carried-forward file')).toBeNull();
  } finally {
    await mounted?.unmount();
    f.close();
  }
});

test('publishes the media page read from SQLite during startup contention without a native re-admission', async () => {
  const startup = holdRecentTestPage<void>();
  let allowed = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...jest.mocked(conversationExecutionNative)()!,
    protectedDataAvailable: async () => allowed,
  });
  const f = openInterleavableRecentSourceDatabase(query =>
    query === 'PRAGMA temp_store = MEMORY' ? startup.promise : undefined,
  );
  let operation: Promise<unknown> | undefined;
  let mounted: Awaited<ReturnType<typeof mountRecords>> | undefined;
  try {
    await seedFile(f);
    operation = f.database.execute('PRAGMA temp_store = MEMORY');
    mounted = await mountRecords();
    await waitFor(() =>
      expect(loadRecentSourceMaterial).toHaveBeenCalledTimes(1),
    );
    expect(
      await screen.findByTestId('records-recent-source-visit:30'),
    ).toBeTruthy();
    await act(async () => {
      await new Promise<void>(resolve => setImmediate(resolve));
      await new Promise<void>(resolve => setImmediate(resolve));
    });
    expect(
      await screen.findByText('Synthetic carried-forward file'),
    ).toBeVisible();
    allowed = false;
    await act(async () => {
      startup.resolve();
      await operation;
    });
    expect(
      await screen.findByText('Synthetic carried-forward file'),
    ).toBeVisible();
    expect(screen.queryByTestId('records-recent-sources-error')).toBeNull();
    expect(loadRecentSourceMaterial).toHaveBeenCalledTimes(1);
  } finally {
    startup.resolve();
    await operation?.catch(() => undefined);
    await mounted?.unmount();
    f.close();
  }
});
