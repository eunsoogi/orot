import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockDocumentReader';
import '../testSupport/mockRecentSourceReader';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { act, screen, within } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import type { RecentMaterialRow } from '../../generatedReports/catalog';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { medicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  loadRecentSourceMaterial,
  readSelectedRecentRecording,
} from '../recentSourceReader';
import {
  holdRecentTestPage,
  pendingVisitReports,
  seedIndexedRecentSources,
  recentRouteProps,
  recentTestExecution,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));

const timestamp = '2026-11-22T09:30:00.000Z';

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
});

test('built-in Records keeps the first committed photo when later reports move above it', async () => {
  const f = openInterleavableRecentSourceDatabase();
  const reports = holdRecentTestPage<RecentMaterialRow[]>();
  const olderReports = holdRecentTestPage<RecentMaterialRow[]>();
  const reportPages = pendingVisitReports().map((report, index) => ({
    ...report,
    // The optional stream straddles the imported photo and hides a newer report on page two.
    createdAt:
      index < 12 ? '2026-11-22T18:32:00.000+09:00' : '2026-11-22T09:30:30.000Z',
  }));
  try {
    await prepareBorrowedDatabase(f.database);
    const records = createRecordRepository(f.database);
    const app = recentRouteProps();
    await seedIndexedRecentSources(records, app.recordings[0]!, timestamp);
    const page = jest.mocked(loadRecentSourceMaterial);
    page
      .mockClear()
      .mockImplementation(async before =>
        (
          await readCommittedRecentSourcePage(
            f.database,
            before && { id: before.key, createdAt: before.createdAt },
          )
        ).map(row => ({ ...row, key: row.id })),
      );
    const reportRead = jest.mocked(loadRecentMaterial);
    reportRead
      .mockClear()
      .mockImplementation(before =>
        before ? olderReports.promise : reports.promise,
      );
    jest
      .mocked(medicalDocumentImportService.getDocument)
      .mockImplementation(async id => {
        const selected = await records.transaction(tx =>
          tx.get('source_record', id),
        );
        return selected?.sourceKind === 'medical_document'
          ? { ...selected, evidenceSpans: [] }
          : null;
      });
    const readAudio = jest.mocked(readSelectedRecentRecording);
    readAudio.mockClear().mockImplementation(async id => {
      const selected = await records.transaction(tx =>
        tx.get('source_record', id),
      );
      return selected?.sourceKind === 'audio_recording' ? selected : null;
    });
    const controller = createNavigationController<AppNavigationRoute>('root');
    await renderRecords(
      controller,
      { ...app, documentImportService: undefined },
      true,
    );

    await act(async () => {
      await page.mock.results[0]?.value;
    });
    expect(page).toHaveBeenCalled();
    const photo = await screen.findByRole('button', {
      name: /Synthetic imported photo/,
    });
    expect(photo).toBeVisible();
    expect(screen.getByTestId('records-recent-sources-loading')).toBeVisible();
    expect(screen.queryByTestId('records-recent-source-visit:30')).toBeNull();

    await act(async () => reports.resolve(reportPages.slice(0, 20)));
    await screen.findByTestId('records-recent-source-visit:30');
    await act(async () => olderReports.resolve(reportPages.slice(20)));
    const timeline = within(screen.getByTestId('records-recent-sources'));
    const visible = timeline.getAllByRole('button');
    const retained = timeline.getAllByRole('button', {
      name: /Synthetic imported photo/,
    });
    expect(retained).toHaveLength(1);
    expect(retained[0]).toBe(photo);
    const firstReport = visible.findIndex(
      row => row.props.testID === 'records-recent-source-visit:30',
    );
    expect(firstReport).toBeGreaterThanOrEqual(0);
    expect(firstReport).toBeLessThan(visible.indexOf(photo));
    expect(screen.queryByTestId('records-recent-view-all')).toBeNull();
  } finally {
    await act(async () => {
      reports.resolve([]);
      olderReports.resolve([]);
    });
    f.close();
  }
});
