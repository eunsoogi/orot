import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { RetainedRecentRecordTestScene } from '../testSupport/RetainedRecentRecordTestScene';
import * as recentSourceReader from '../recentSourceReader';
import { loadRecentSourceStorage } from '../recentSourceStorage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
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

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));
jest.mock('../recentSourceStorage', () => ({
  loadRecentSourceStorage: jest.fn(),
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

    const native = jest.fn(async () => '00000000-0000-4000-8000-000000000001');
    const restoreExecution = installNativeModule(
      'ConversationExecutionModule',
      {
        addListener: jest.fn(),
        removeListeners: jest.fn(),
        encounterProtectedDataGeneration: native,
      },
    );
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
    let sawContinuation = false;
    let select!: (tab: AppRootTab) => void;
    const loadMemories = () =>
      readSavedLocalMemoryDatabase(database, () => true);
    try {
      await prepareBorrowedDatabase(database);
      await completeCanonicalLocalStorageSetup(database, repo, () => true);
      await seedIndexedRecentSources(
        repo,
        originalProps.recordings[0]!,
        timestamp,
      );
      const sample = {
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
          kind: 'preference' as const,
          provenance: { sourceIds: [], reviewState: 'user_confirmed' as const },
        },
      };
      await memory.append(sample);
      if (kind === 'memory' && returnFirst) {
        // Put more withdrawn entries ahead than the initial 21-row probe.
        // The mounted route must reach the exact authorized older body.
        for (let i = 0; i < 22; i += 1) {
          const hidden = `synthetic-withdrawn-${i}`;
          await memory.append({
            ...sample,
            id: hidden,
            createdAt: sample.createdAt + i + 1,
            meta: { ...sample.meta, memoryKey: hidden },
          });
          await database.execute(
            'INSERT INTO agent_memory_removed_sources(source_id) VALUES (?)',
            [hidden],
          );
        }
      }
      jest
        .mocked(conversationExecutionNative)
        .mockReturnValue(recentTestExecution);
      // Keep the stock indexed SQL, owner stamp, and selected recording reader.
      jest.mocked(loadRecentSourceStorage).mockResolvedValue({
        openLocalAgentMemoryDatabase: async () => database,
        isCurrentLocalAgentMemoryDatabase: candidate => candidate === database,
        openLocalStorage: async () => repo,
        isCurrentLocalRecordRepository: candidate => candidate === repo,
      } as Awaited<ReturnType<typeof loadRecentSourceStorage>>);
      const readRecording = jest.spyOn(
        recentSourceReader,
        'readSelectedRecentRecording',
      );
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
        .mockImplementation(async (before, options) => {
          const page = await readProtectedRecentMaterialPage(
            { database, isCurrent: () => true },
            before,
            options!,
          );
          sawContinuation ||= page.kind === 'pending';
          return page;
        });
      expect(
        (await recentSourceReader.loadRecentSourceMaterial()).map(
          row => row.id,
        ),
      ).toContain('audio-43');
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
      if (kind === 'memory' && returnFirst) expect(sawContinuation).toBe(true);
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
        expect(readRecording).toHaveBeenCalledWith(
          'audio-43',
          expect.any(Function),
          expect.any(Function),
        );
      } else {
        await screen.findByTestId('medical-document-source-view');
        expect(controller.getSnapshot().currentRoute.name).toBe(
          'medical-document-detail',
        );
        expect(medicalDocumentImportService.getDocument).toHaveBeenCalledWith(
          'imported-photo',
          expect.any(Function),
        );
      }
      await act(async () => {
        expect(await controller.requestBack()).toBe(true);
      });
      expect(controller.getSnapshot().currentRoute.name).toBe('root');
      expect(play).not.toHaveBeenCalled();
    } finally {
      await cleanup();
      restoreExecution();
      AppState.currentState = previous;
      f.close();
      jest.restoreAllMocks();
    }
  },
);
