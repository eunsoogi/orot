import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createNavigationController } from '../../navigation/navigationController';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { loadRecentSourceMaterial } from '../recentSourceReader';
import {
  recentRouteProps,
  recentTestExecution,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock('../../generatedReports/recentMaterialReader');
jest.mock('../recentSourceReader');

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

test.each([true, false])(
  'Records without a UIKit receipt (protected access %s)',
  async allowed => {
    const phase = AppState.currentState;

    const report = jest.fn();
    const f = openInterleavableRecentSourceDatabase();
    let view: Awaited<ReturnType<typeof renderRecords>> | undefined;
    const title = 'Synthetic diagnostic fallback document';
    try {
      AppState.currentState = 'active';
      setDiagnostics({
        enabled: true,
        reportRecentAttempt: report,
      });
      jest.mocked(conversationExecutionNative).mockReturnValue({
        ...recentTestExecution,
        protectedDataAvailable: async () => allowed,
      });
      jest.mocked(loadRecentMaterial).mockResolvedValue([]);
      await prepareBorrowedDatabase(f.database);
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
      expect(await screen.findByText(title)).toBeVisible();
      expect(load).toHaveBeenCalledTimes(1);
      expect(report).toHaveBeenCalledWith(
        'source_read',
        'completed',
        expect.any(Number),
        expect.any(Number),
      );
      expect(report).toHaveBeenCalledWith(
        'first_row',
        'completed',
        expect.any(Number),
        expect.any(Number),
      );
    } finally {
      await view?.unmount();
      f.close();
      setDiagnostics.restore();
      AppState.currentState = phase;
    }
  },
);
