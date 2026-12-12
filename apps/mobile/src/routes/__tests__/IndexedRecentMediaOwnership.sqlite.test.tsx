import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { medicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { AppText } from '../../layout/AppText';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { useRecordingSelection } from '../../recording/RecordingSelectionContext';
import * as secure from '../../storage/secureDatabase';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  holdRecentTestPage,
  recentRouteProps,
  recentTestExecution,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(async () => []),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../recentSourceStorage', () => ({
  loadRecentSourceStorage: async () => require('../../storage/secureDatabase'),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../medicalDocuments/medicalDocumentImportService', () => {
  const actual = jest.requireActual(
    '../../medicalDocuments/medicalDocumentImportService',
  );
  return {
    ...actual,
    medicalDocumentImportService: {
      ...actual.medicalDocumentImportService,
      getDocument: jest.fn(),
    },
  };
});
function RecordingProbe() {
  const { selection } = useRecordingSelection();
  return (
    <AppText testID="synthetic-selected-audio">
      {selection?.summary.source.title}:{String(selection?.autoPlay)}
    </AppText>
  );
}
test('cold and returned indexed audio and documents open their exact routes; stale audio never enters Review', async () => {
  const initialPhase = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
  const original = openInterleavableRecentSourceDatabase();
  const replacement = openInterleavableRecentSourceDatabase();
  const release = holdRecentTestPage<void>();
  let hold = false;
  let picked = false;
  let deny = false;
  let mounted: Awaited<ReturnType<typeof renderRecords>> | undefined;
  const app = recentRouteProps();
  const array = app.recordings[0]!;
  const audioID = 'indexed-audio';
  const documentID = 'indexed-document';
  const selectedOwner = expect.any(Function);
  const line = 'records-recent-source-' + audioID;
  try {
    await runMigrations(original.database);
    await runMigrations(replacement.database);
    const repo = createRecordRepository(original.database);
    const newRepo = createRecordRepository(replacement.database);
    const document = {
      id: documentID,
      sourceKind: 'medical_document' as const,
      title: 'Synthetic indexed document',
      ingestedAt: '2026-11-05T09:00:00Z',
      provenance: { origin: 'imported' as const, sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' as const },
    };
    await repo.put('source_record', {
      ...array,
      id: audioID,
      title: 'Synthetic original recording',
    });
    await newRepo.put('source_record', {
      ...array,
      id: audioID,
      title: 'Synthetic replacement recording',
    });
    await repo.put('source_record', document);
    await newRepo.put('source_record', document);
    const stable: typeof repo = {
      ...repo,
      async transaction(operation) {
        if (deny) throw new Error('Synthetic protected owner denial');
        const result = await repo.transaction(operation);
        if (hold) {
          picked = true;
          await release.promise;
        }
        return result;
      },
    };
    let current = stable;
    let database = original.database;
    jest
      .mocked(secure.openLocalStorage)
      .mockImplementation(async () => current);
    jest
      .mocked(secure.openLocalAgentMemoryDatabase)
      .mockImplementation(async () => database);
    jest
      .mocked(secure.isCurrentLocalRecordRepository)
      .mockImplementation(owner => owner === current);
    jest
      .mocked(secure.isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(owner => owner === database);
    let documentCase: 'ready' | 'denied' | 'foreign' = 'ready';
    const openDocument = jest
      .mocked(medicalDocumentImportService.getDocument)
      .mockImplementation(async (id: string) => {
        if (documentCase === 'denied')
          throw new Error('Synthetic protected document denial');
        if (documentCase === 'foreign')
          return {
            ...document,
            id: 'unrelated-document',
            title: 'Synthetic unrelated document',
            evidenceSpans: [],
          };
        const row = await current.transaction(transaction =>
          transaction.get('source_record', id),
        );
        return row?.sourceKind === 'medical_document'
          ? { ...row, evidenceSpans: [] }
          : null;
      });
    const controller = createNavigationController<AppNavigationRoute>('root');
    mounted = await renderRecords(
      controller,
      {
        ...app,
        recordings: [],
        // Passing an explicit service opts the Records route out of indexed documents.
        documentImportService: undefined,
      },
      true,
      undefined,
      route => (route === 'recording-review' ? <RecordingProbe /> : null),
      undefined,
      'overview',
    );
    const selectTab = async (name: 'records' | 'overview') =>
      fireEvent.press(await screen.findByTestId('navigation-tab-' + name));
    const back = async () => {
      const key = controller.getSnapshot().currentRoute.key;
      await act(async () =>
        expect(controller.reconcileNativeBack(key)).toBe(true),
      );
      expect(controller.getSnapshot().routes).toHaveLength(1);
    };
    await selectTab('records');
    for (const pass of ['cold', 'retained-tab-return'] as const) {
      if (pass !== 'cold') {
        await selectTab('overview');
        await selectTab('records');
      }
      await fireEvent.press(await screen.findByTestId(line));
      expect(
        await screen.findByText('Synthetic original recording:false'),
      ).toBeVisible();
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'recording-review',
      );
      expect(controller.getSnapshot().routes).toHaveLength(2);
      await back();
      await fireEvent.press(
        await screen.findByTestId('medical-document-source-0'),
      );
      expect(
        await screen.findByText('Synthetic indexed document'),
      ).toBeVisible();
      expect(openDocument.mock.lastCall).toEqual([documentID, selectedOwner]);
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'medical-document-detail',
      );
      expect(controller.getSnapshot().routes).toHaveLength(2);
      await back();
    }
    for (const unavailable of ['denied', 'foreign'] as const) {
      documentCase = unavailable;
      await fireEvent.press(
        await screen.findByTestId('medical-document-source-0'),
      );
      const detail = await screen.findByTestId(
        'medical-document-detail-fallback',
      );
      expect(await within(detail).findByRole('alert')).toBeVisible();
      expect(screen.queryByText('Synthetic unrelated document')).toBeNull();
      expect(openDocument.mock.lastCall).toEqual([documentID, selectedOwner]);
      await back();
    }
    documentCase = 'ready';
    deny = true;
    await fireEvent.press(await screen.findByTestId(line));
    await act(async () => {});
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
    deny = false;
    hold = true;
    await fireEvent.press(screen.getByTestId(line));
    await waitFor(() => expect(picked).toBe(true));
    await act(async () => {
      current = newRepo;
      database = replacement.database;
      release.resolve();
    });
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
    expect(screen.queryByTestId('synthetic-selected-audio')).toBeNull();
    await fireEvent.press(screen.getByTestId(line));
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
    await selectTab('overview');
    await selectTab('records');
    await fireEvent.press(await screen.findByTestId(line));
    expect(
      await screen.findByText('Synthetic replacement recording:false'),
    ).toBeVisible();
    await back();
  } finally {
    release.resolve();
    await mounted?.unmount();
    original.close();
    replacement.close();
    AppState.currentState = initialPhase;
  }
});
