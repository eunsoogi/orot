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
  render,
  screen,
} from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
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
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';

import { medicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { recordingService } from '../../recording/recordingService';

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
const id = 'synthetic-owned-memory';
const body = 'Synthetic exact local Memory body';

test.each([
  ['memory', false],
  ['memory', true],
  ['recording', false],
  ['recording', true],
  ['document', false],
  ['document', true],
] as const)(
  'opens exact selected non-generated %s (tab return first=%s)',
  async (kind, returnFirst) => {
    const previous = AppState.currentState;
    const previousBridge = NativeModules.ConversationExecutionModule;
    const native = jest.fn(async () => '00000000-0000-4000-8000-000000000001');
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: native,
    };
    AppState.currentState = 'active';
    const f = openInterleavableRecentSourceDatabase();
    const database = guardedNativeDatabase(f.database);
    const repo = createRecordRepository(database);
    const memory = new SqlCipherAgentMemoryStorage(database);
    const controller = createNavigationController<AppNavigationRoute>('root');
    const play = jest.spyOn(recordingService, 'playRange');
    const originalProps = recentRouteProps();
    const props = {
      ...originalProps,
      documentImportService: undefined,
      recordings: [],
    };
    let select!: (tab: AppRootTab) => void;
    const loadMemories = () =>
      readSavedLocalMemoryDatabase(database, () => true);
    try {
      await runMigrations(database);
      await completeCanonicalLocalStorageSetup(database, repo, () => true);
      await seedIndexedRecentSources(
        repo,
        originalProps.recordings[0]!,
        timestamp,
      );
      await memory.append({
        id,
        text: body,
        vector: new Float32Array([1]),
        tags: [],
        entities: [],
        importance: 0.5,
        createdAt: Date.parse('2026-11-24T01:00:00Z'),
        reinforcements: 0,
        meta: {
          memoryKey: id,
          kind: 'preference',
          provenance: { sourceIds: [], reviewState: 'user_confirmed' },
        },
      });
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
      jest
        .mocked(readSelectedRecentRecording)
        .mockImplementation(async selectedId => {
          const selected = await repo.transaction(tx =>
            tx.get('source_record', selectedId),
          );
          return selected?.sourceKind === 'audio_recording' &&
            selected.id === selectedId
            ? selected
            : null;
        });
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
      expect((await loadRecentSourceMaterial()).map(row => row.id)).toContain(
        'audio-43',
      );
      expect((await loadMemories()).map(row => row.id)).toContain(id);
      await render(
        <RetainedRecentRecordTestScene
          {...{ controller, props, loadMemories }}
          setSelect={value => {
            select = value;
          }}
        />,
      );
      await act(async () => select('records'));
      const memoryRow =
        kind === 'memory'
          ? 'records-recent-source-memory:agent:' + id
          : kind === 'recording'
            ? 'records-recent-source-audio-43'
            : 'medical-document-source-0';
      await screen.findByTestId(memoryRow);
      if (returnFirst) {
        await act(async () => select('settings'));
        expect(screen.queryByTestId(memoryRow)).toBeNull();
        expect(
          screen.queryByTestId(memoryRow, { includeHiddenElements: true }),
        ).not.toBeNull();
        await act(async () => select('records'));
      }
      await fireEvent.press(await screen.findByTestId(memoryRow));
      if (kind === 'memory') {
        await screen.findByTestId('saved-memory-detail');
        expect(controller.getSnapshot().currentRoute.name).toBe(
          'saved-memory-detail',
        );
        expect(await screen.findByText(body)).toBeVisible();
      } else if (kind === 'recording') {
        await screen.findByTestId('recording-review-layout');
        expect(controller.getSnapshot().currentRoute.name).toBe(
          'recording-review',
        );
        expect(readSelectedRecentRecording).toHaveBeenCalledWith('audio-43');
      } else {
        await screen.findByTestId('medical-document-source-view');
        expect(controller.getSnapshot().currentRoute.name).toBe(
          'medical-document-detail',
        );
        expect(medicalDocumentImportService.getDocument).toHaveBeenCalledWith(
          'imported-photo',
        );
      }
      await act(async () => {
        expect(await controller.requestBack()).toBe(true);
      });
      expect(controller.getSnapshot().currentRoute.name).toBe('root');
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
