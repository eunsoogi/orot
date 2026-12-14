import { bindIndexedRecentDocumentOwner } from '../indexedRecentDocumentOwner';
import { loadRecentSourceMaterial } from '../recentSourceReader';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { AppText } from '../../layout/AppText';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import * as secure from '../../storage/secureDatabase';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import {
  AppRetainedConversationTab,
  rootTabPresentationGuards,
} from '../AppRetainedConversationTab';
import { AppRouteContent } from '../AppRouteContent';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { RecordSourceNavigationProvider } from '../RecordSourceNavigation';
import { RecordsHubSection } from '../RecordsHubSection';
import { RecordsSourcePaging } from '../RecordsSourcePagingContext';
import {
  holdRecentTestPage,
  recentRouteProps,
  recentTestExecution,
} from '../testSupport/recentRecordsRouteTestSupport';
import { useAppRootTab } from '../useAppRootTab';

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
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

jest.mock('../recentSourceReader', () => ({
  ...jest.requireActual('../recentSourceReader'),
  loadRecentSourceMaterial: jest.fn(),
}));
jest.mock('../../medicalDocuments/medicalDocumentImportService', () => {
  const service = jest.requireActual(
    '../../medicalDocuments/medicalDocumentImportService',
  );
  const bridge = require('../../storage/secureDatabase');
  return {
    ...service,
    medicalDocumentImportService: service.createMedicalDocumentImportService({
      loadRepository: bridge.openLocalStorage,
      isCurrentRepository: bridge.isCurrentLocalRecordRepository,
    }),
  };
});

test('indexed document reopens after a real retained tab return, but never publishes a held wrong-owner same ID', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
  const a = openInterleavableRecentSourceDatabase();
  const b = openInterleavableRecentSourceDatabase();
  const release = holdRecentTestPage<void>();
  const entered = jest.fn();
  const firstTitle = 'Synthetic original selected document';
  const secondTitle = 'Synthetic replacement same-ID document';
  const id = 'synthetic-indexed-doc';
  try {
    await runMigrations(a.database);
    await runMigrations(b.database);
    const baseA = createRecordRepository(a.database);
    const repoB = createRecordRepository(b.database);
    const doc = {
      id,
      sourceKind: 'medical_document' as const,
      ingestedAt: '2026-11-05T09:00:00Z',
      provenance: { origin: 'imported' as const, sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' as const },
    };
    await baseA.put('source_record', { ...doc, title: firstTitle });
    await repoB.put('source_record', { ...doc, title: secondTitle });
    let hold = false;
    const get = jest.fn(async (selected: string) => {
      const original = await baseA.sourceRecords.get(selected);
      if (hold) {
        entered();
        await release.promise;
      }
      return original;
    });
    const evidence = jest.fn(baseA.evidenceSpans.listForSourceRecord);
    const repoA = {
      ...baseA,
      sourceRecords: { ...baseA.sourceRecords, get },
      evidenceSpans: { ...baseA.evidenceSpans, listForSourceRecord: evidence },
    };
    const replacementGet = jest.spyOn(repoB.sourceRecords, 'get');
    let repo = repoA as typeof baseA;
    let owner = a.database;
    jest.mocked(secure.openLocalStorage).mockImplementation(async () => repo);
    jest
      .mocked(secure.openLocalAgentMemoryDatabase)
      .mockImplementation(async () => owner);
    jest
      .mocked(secure.isCurrentLocalRecordRepository)
      .mockImplementation(candidate => candidate === repo);
    jest
      .mocked(secure.isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(candidate => candidate === owner);
    jest
      .mocked(loadRecentSourceMaterial)
      .mockImplementation(async (before, options) => {
        const listedOwner = owner;
        return (
          await readCommittedRecentSourcePage(
            listedOwner,
            before && { id: before.key, createdAt: before.createdAt },
            options?.signal,
          )
        ).map(row =>
          bindIndexedRecentDocumentOwner(row, () =>
            secure.isCurrentLocalAgentMemoryDatabase(listedOwner),
          ),
        );
      });
    const controller = createNavigationController<AppNavigationRoute>('root');
    const props = {
      ...recentRouteProps(),
      recordings: [],
      documentImportService: undefined,
    };
    let select!: ReturnType<typeof useAppRootTab>['selectActiveTab'];
    function Scene() {
      const tab = useAppRootTab();
      select = tab.selectActiveTab;
      return (
        <RecordsSourcePaging.Provider value>
          <RecordSourceNavigationProvider>
            <NavigationRouteAdapter controller={controller}>
              {actions => {
                const records = (
                  <AppRouteContent
                    {...props}
                    actions={actions}
                    activeTab="records"
                    recordsTabAuthority={tab.recordsTabAuthority}
                  />
                );
                return (
                  <AppRetainedConversationTab
                    actions={actions}
                    activeTab={tab.activeTab}
                    conversationOnOverview
                    renderConversation={(_actions, child) => child}
                    {...rootTabPresentationGuards(
                      controller,
                      actions.route,
                      tab.activeTabRef,
                      true,
                    )}
                  >
                    {actions.route.name !== 'root' ? (
                      records
                    ) : tab.activeTab === 'records' ? (
                      <RecordsHubSection>{records}</RecordsHubSection>
                    ) : (
                      <AppText>Synthetic sibling</AppText>
                    )}
                  </AppRetainedConversationTab>
                );
              }}
            </NavigationRouteAdapter>
          </RecordSourceNavigationProvider>
        </RecordsSourcePaging.Provider>
      );
    }
    await render(<Scene />);
    await act(async () => select('records'));
    const item = async () => screen.findByTestId('medical-document-source-0');
    const back = async () => {
      await act(async () => expect(await controller.requestBack()).toBe(true));
      expect(controller.getSnapshot().currentRoute.name).toBe('root');
    };
    await fireEvent.press(await item());
    expect(await screen.findByText(firstTitle)).toBeVisible();
    expect(get).toHaveBeenLastCalledWith(id);
    await back();
    await act(async () => select('settings'));
    expect(screen.queryByTestId('medical-document-source-0')).toBeNull();
    expect(
      screen.queryByTestId('medical-document-source-0', {
        includeHiddenElements: true,
      }),
    ).not.toBeNull();
    await act(async () => select('records'));
    await fireEvent.press(await item());
    expect(await screen.findByText(firstTitle)).toBeVisible();
    await back();
    expect(evidence).toHaveBeenCalledTimes(2);
    hold = true;
    await fireEvent.press(await item());
    await waitFor(() => expect(entered).toHaveBeenCalledTimes(1));
    await act(async () => {
      owner = b.database;
      repo = repoB;
      release.resolve();
    });
    expect(screen.queryByText(firstTitle)).toBeNull();
    expect(screen.queryByText(secondTitle)).toBeNull();
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(evidence).toHaveBeenCalledTimes(2);
    expect(replacementGet).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('medical-document-detail-retry'));
    expect(replacementGet).not.toHaveBeenCalled();
    await back();
    await fireEvent.press(await item());
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
    expect(screen.queryByText(secondTitle)).toBeNull();
  } finally {
    release.resolve();
    await cleanup();
    a.close();
    b.close();
    AppState.currentState = previous;
  }
});
