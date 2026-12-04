import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import type { RecentMaterialRow } from '../../generatedReports/catalog';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { medicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { RecordingSourceRecord } from '../../recording/recordingTypes';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { notifyRecentSourceSaved } from '../../storage/recentSourceEvents';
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

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));
jest.mock('../recentSourceReader', () => ({
  loadRecentSourceMaterial: jest.fn(),
  readSelectedRecentRecording: jest.fn(),
}));
jest.mock('../../medicalDocuments/medicalDocumentImportService', () => ({
  medicalDocumentImportService: {
    listDocuments: jest.fn(),
    getDocument: jest.fn(),
  },
}));

const timestamp = '2026-11-22T09:30:00.000Z';

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
});

test('built-in Records exposes only the certified global prefix and opens exact originals', async () => {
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
    await runMigrations(f.database);
    const records = createRecordRepository(f.database);
    const app = recentRouteProps();
    const source = await seedIndexedRecentSources(
      records,
      app.recordings[0]!,
      timestamp,
    );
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
    expect(screen.queryByText('Synthetic imported photo')).toBeNull();
    expect(screen.queryByTestId('records-recent-view-all')).toBeNull();
  } finally {
    await act(async () => {
      reports.resolve([]);
      olderReports.resolve([]);
    });
    f.close();
  }
});
