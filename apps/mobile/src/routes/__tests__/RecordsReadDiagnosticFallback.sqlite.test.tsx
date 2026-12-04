import { screen } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createNavigationController } from '../../navigation/navigationController';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { loadRecentSourceMaterial } from '../recentSourceReader';
import { hasRecordsNativeSnapshotSurface } from '../RecordsSnapshotSurface';
import {
  recentRouteProps,
  recentTestExecution,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../generatedReports/recentMaterialReader');
jest.mock('../recentSourceReader');

test.each([true, false])(
  'Records without a UIKit receipt (protected access %s)',
  async allowed => {
    expect(hasRecordsNativeSnapshotSurface).toBe(false);
    const phase = AppState.currentState;
    const diagnostics = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    const f = openInterleavableRecentSourceDatabase();
    let view: Awaited<ReturnType<typeof renderRecords>> | undefined;
    const title = 'Synthetic diagnostic fallback document';
    try {
      AppState.currentState = 'active';
      NativeModules.OrotProviderDiagnostics = {
        enabled: true,
        reportRecentAttempt: report,
      };
      jest.mocked(conversationExecutionNative).mockReturnValue({
        ...recentTestExecution,
        protectedDataAvailable: async () => allowed,
      });
      jest.mocked(loadRecentMaterial).mockResolvedValue([]);
      await runMigrations(f.database);
      await createRecordRepository(f.database).put('source_record', {
        id: 'diagnostic-fallback-document',
        sourceKind: 'medical_document',
        ingestedAt: '2035-01-01T00:00:00.000Z',
        title,
        provenance: { origin: 'imported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
      const load = jest.mocked(loadRecentSourceMaterial);
      load.mockClear().mockImplementation(async (before, options) => {
        const rows = await readCommittedRecentSourcePage(
          f.database,
          before && { id: before.key, createdAt: before.createdAt },
          options?.signal,
          options?.canRetry,
        );
        return rows.map(row => ({ ...row, key: row.id }));
      });
      view = await renderRecords(
        createNavigationController<AppNavigationRoute>('root'),
        { ...recentRouteProps(), documentImportService: undefined },
        true,
      );
      if (allowed) {
        expect(await screen.findByText(title)).toBeVisible();
        expect(report).toHaveBeenCalledWith(
          'source_read',
          'completed',
          expect.any(Number),
          expect.any(Number),
        );
      } else {
        expect(
          await screen.findByTestId('records-recent-sources-retry'),
        ).toBeVisible();
        expect(screen.queryByText(title)).toBeNull();
        expect(load).not.toHaveBeenCalled();
        expect(report).toHaveBeenCalledWith(
          'admission',
          'unavailable',
          expect.any(Number),
          expect.any(Number),
        );
      }
      expect(report.mock.calls.some(([stage]) => stage === 'first_row')).toBe(
        false,
      );
    } finally {
      await view?.unmount();
      f.close();
      NativeModules.OrotProviderDiagnostics = diagnostics;
      AppState.currentState = phase;
    }
  },
);
