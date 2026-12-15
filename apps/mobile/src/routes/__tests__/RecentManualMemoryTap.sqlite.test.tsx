import {
  openLocalStorage,
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
  isCurrentLocalRecordRepository,
} from '../../storage/secureDatabase';
import { RecordsRecentSourceEntry } from '../RecordsRecentSourceEntry';
import { RetainedRecentRecordTestScene } from '../testSupport/RetainedRecentRecordTestScene';
import {
  loadRecentSourceMaterial,
  readSelectedRecentRecording,
} from '../recentSourceReader';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
  render,
  screen,
} from '@testing-library/react-native';
import { AccessibilityInfo, AppState, NativeModules } from 'react-native';
import {
  createManualHistoryRepository,
  createRecordRepository,
  runMigrations,
} from '@orot/storage';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppRootTab } from '../../navigation/rootTabs';
import {
  recentRouteProps,
  recentTestExecution,
  seedIndexedRecentSources,
} from '../testSupport/recentRecordsRouteTestSupport';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import { medicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { unifySavedMemories } from '../../memory/unifiedSavedMemories';
import { recordingService } from '../../recording/recordingService';
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
}));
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
jest.mock('../RecordsRecentSourceEntry', () => ({
  RecordsRecentSourceEntry: jest.fn(
    jest.requireActual('../RecordsRecentSourceEntry').RecordsRecentSourceEntry,
  ),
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
const id = 'conversation-local-memory:synthetic-note';
const body = 'Synthetic exact local Memory body';
test.each(['cold', 'return', 'corrected', 'recreated', 'denied'] as const)(
  'Records opens only the exact protected manual note: %s',
  async mode => {
    const previous = AppState.currentState;
    const previousBridge = NativeModules.ConversationExecutionModule;
    const native = jest.fn<Promise<string | undefined>, []>(
      async () => '00000000-0000-4000-8000-000000000001',
    );
    NativeModules.ConversationExecutionModule = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      encounterProtectedDataGeneration: native,
    };
    AppState.currentState = 'active';
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    const f = openInterleavableRecentSourceDatabase();
    const database = guardedNativeDatabase(f.database);
    const repo = createRecordRepository(database);
    let ids = 0;
    const noteDraft = {
      kind: 'note',
      title: 'Synthetic note title',
      details: body,
      effectiveDate: { status: 'unknown' },
    } as const;
    const memory = createManualHistoryRepository(database, {
      createId: () => (ids++ === 1 ? 'synthetic-successor' : id),
      clock: () => '2026-11-24T01:00:00.000Z',
    });
    const storage = { ...repo, manualHistory: memory };
    jest.mocked(openLocalStorage).mockResolvedValue(storage);
    jest
      .mocked(isCurrentLocalRecordRepository)
      .mockImplementation(value => value === storage);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(value => value === database);
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
    const controller = createNavigationController<AppNavigationRoute>('root');
    const play = jest.spyOn(recordingService, 'playRange');
    const originalProps = recentRouteProps();
    const props = {
      ...originalProps,
      documentImportService: undefined,
      recordings: [],
    };
    let select!: (tab: AppRootTab) => void;
    const loadMemories = async () =>
      unifySavedMemories(
        [],
        (await memory.list()).map(note => ({
          ...note,
          provenance: { origin: note.provenance.origin },
        })),
      );
    try {
      await runMigrations(database);
      await completeCanonicalLocalStorageSetup(database, repo, () => true);
      await seedIndexedRecentSources(
        repo,
        originalProps.recordings[0]!,
        timestamp,
      );
      await memory.create(noteDraft);
      jest
        .mocked(conversationExecutionNative)
        .mockReturnValue(recentTestExecution);
      jest
        .mocked(loadRecentSourceMaterial)
        .mockImplementation(async (before, options) =>
          (
            await readCommittedRecentSourcePage(
              database,
              before && { id: before.key, createdAt: before.createdAt },
              options?.signal,
            )
          ).map(row => ({ ...row, key: row.id })),
        );
      jest.mocked(readSelectedRecentRecording).mockResolvedValue(null);
      jest
        .mocked(medicalDocumentImportService.getDocument)
        .mockImplementation(async selectedId => {
          const selected = await repo.transaction(tx =>
            tx.get('source_record', selectedId),
          );
          return selected?.sourceKind === 'medical_document'
            ? { ...selected, evidenceSpans: [] }
            : null;
        });
      jest
        .mocked(loadRecentMaterial)
        .mockImplementation((before, options) =>
          readProtectedRecentMaterialPage(
            { database, isCurrent: () => true },
            before,
            options!,
          ),
        );
      await render(
        <RetainedRecentRecordTestScene
          {...{ controller, props, loadMemories }}
          setSelect={value => {
            select = value;
          }}
        />,
      );
      await act(async () => select('records'));
      const memoryRow = 'records-recent-source-memory:' + id;
      await screen.findByTestId(memoryRow);
      if (mode !== 'cold') {
        await act(async () => select('settings'));
        expect(screen.queryByTestId(memoryRow)).toBeNull();
        expect(
          screen.queryByTestId(memoryRow, { includeHiddenElements: true }),
        ).not.toBeNull();
        await act(async () => select('records'));
      }
      const tap = jest
        .mocked(RecordsRecentSourceEntry)
        .mock.calls.slice()
        .reverse()
        .find(
          ([row]) => row.record.id === 'memory:' + id && !row.disabled,
        )?.[0].onOpen;
      if (!tap) throw new Error('Missing mounted exact Memory tap');
      native.mockClear();
      if (mode === 'corrected')
        await memory.correct(id, {
          ...noteDraft,
          details: 'Synthetic successor',
          correctionNote: 'Synthetic correction',
        });
      if (mode === 'recreated') {
        await memory.delete(id);
        ids = 0;
        await memory.create({
          ...noteDraft,
          title: 'Synthetic other original',
        });
      }
      if (mode === 'denied') native.mockResolvedValue(undefined);
      if (mode === 'corrected' || mode === 'recreated' || mode === 'denied') {
        await act(async () => tap());
        await waitFor(() => expect(native).toHaveBeenCalled());
        expect(controller.getSnapshot().currentRoute.name).toBe('root');
        expect(screen.queryByTestId('saved-memory-detail')).toBeNull();
        return;
      }
      await fireEvent.press(await screen.findByTestId(memoryRow));
      await screen.findByTestId('saved-memory-detail');
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'saved-memory-detail',
      );
      expect(await screen.findByText(body)).toBeVisible();
      await act(async () => {
        expect(await controller.requestBack()).toBe(true);
      });
      expect(controller.getSnapshot().currentRoute.name).toBe('root');
      expect(readSelectedRecentRecording).not.toHaveBeenCalled();
      expect(play).not.toHaveBeenCalled();
    } finally {
      await cleanup();
      NativeModules.ConversationExecutionModule = previousBridge;
      AppState.currentState = previous;
      f.close();
      jest.restoreAllMocks();
    }
  },
);
