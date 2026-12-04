import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { act, screen } from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { AppState, NativeModules, type AppStateStatus } from 'react-native';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { loadRecentSourceMaterial } from '../recentSourceReader';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  captureRecentReadiness,
  fixture,
} from '../testSupport/recentRecordsRetainedPaintTestSupport';
import {
  holdRecentTestPage,
  recentRouteProps,
  recentTestExecution,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock('../RecordsSnapshotSurface');
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../recentSourceReader', () => ({
  loadRecentSourceMaterial: jest.fn(),
  readSelectedRecentRecording: jest.fn(),
}));
jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(async () => []),
}));

const { mediaId, memoryId, file, memory, error, retry } = fixture;

test.each([
  'held writer',
  'locked held writer',
  'unsettled held writer',
] as const)(
  'Records settles actual paired SQLite reads after foreground: %s',
  async journey => {
    const original = AppState.currentState;
    const previousSink = NativeModules.OrotProviderDiagnostics;
    const stage = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled: true, report: stage };
    AppState.currentState = 'active';
    const state = new Set<(value: AppStateStatus) => void>();
    const execution = new Set<(event: ConversationExecutionEvent) => void>();
    const appState = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_name, listener) => {
        state.add(listener);
        return { remove: () => state.delete(listener) };
      });
    const native = (event: ConversationExecutionEvent) => {
      for (const listener of [...execution]) listener(event);
    };
    const phase = (value: AppStateStatus) => {
      AppState.currentState = value;
      const event: ConversationExecutionEvent = {
        kind: value === 'active' ? 'foreground' : 'phase',
      };
      native(event);
      for (const listener of [...state]) listener(value);
    };
    let protectedDataAvailable = true;
    const proof = jest.fn(async () => protectedDataAvailable);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      ...recentTestExecution,
      currentPhase: () =>
        AppState.currentState === 'active' ? 'active' : 'background',
      protectedDataAvailable: proof,
      subscribe: listener => {
        execution.add(listener);
        return () => execution.delete(listener);
      },
    });
    const writerQueued = holdRecentTestPage<void>();
    const writerFinish = holdRecentTestPage<void>();
    const statements: string[] = [];
    const fixtureDb = openInterleavableRecentSourceDatabase(
      sql => {
        if (sql !== 'UPDATE synthetic_foreground_contention SET value = 1')
          return;
        writerQueued.resolve();
        return writerFinish.promise;
      },
      sql => statements.push(sql),
    );
    const { database } = fixtureDb;
    const lease = {
      database,
      isCurrent: () =>
        protectedDataAvailable && AppState.currentState === 'active',
    };
    const readiness = captureRecentReadiness(lease);
    jest.mocked(loadRecentMaterial).mockImplementation((before, options) => {
      if (!options) throw new Error('Missing fixture page owner.');
      return readProtectedRecentMaterialPage(
        { database, isCurrent: () => true },
        before,
        options,
      );
    });

    jest
      .mocked(loadRecentSourceMaterial)
      .mockImplementation(async (before, options) => {
        const owner = options?.settledOwner;
        const onSettled = options?.registerSettled;
        const rows = await readCommittedRecentSourcePage(
          database,
          before && { id: before.key, createdAt: before.createdAt },
          options?.signal,
          options?.canRetry,
          owner && onSettled
            ? { owner: () => owner() && lease.isCurrent(), onSettled }
            : undefined,
        );
        return rows.map(row => ({ ...row, key: row.id }));
      });
    try {
      await runMigrations(database);
      await database.execute(
        'CREATE TABLE synthetic_foreground_contention(value INTEGER)',
      );
      await database.execute(
        'INSERT INTO synthetic_foreground_contention VALUES (0)',
      );
      await createRecordRepository(database).put('source_record', {
        id: mediaId,
        title: file,
        sourceKind: 'medical_document',
        ingestedAt: '2026-11-24T02:00:00Z',
        provenance: { origin: 'imported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
      await new SqlCipherAgentMemoryStorage(database).append({
        id: memoryId,
        text: 'Synthetic protected body that never appears',
        vector: new Float32Array([1]),
        tags: [],
        entities: [],
        importance: 0.5,
        createdAt: Date.parse('2026-11-24T01:00:00Z'),
        reinforcements: 0,
        meta: {
          memoryKey: memoryId,
          kind: 'preference',
          provenance: { sourceIds: [], reviewState: 'user_confirmed' },
        },
      });
      const view = await renderRecords(
        createNavigationController<AppNavigationRoute>('root'),
        { ...recentRouteProps(), documentImportService: undefined },
        'app-default',
        readiness.Wrapper,
      );
      let write: Promise<unknown> | undefined;
      try {
        const displayedFile = await screen.findByText(file);
        const displayedMemory = await screen.findByTestId(memory);
        const reads = [loadRecentSourceMaterial, loadRecentMaterial].map(
          loader => jest.mocked(loader).mock.calls.length,
        );
        await act(async () => {
          write = database.execute(
            'UPDATE synthetic_foreground_contention SET value = 1',
          );
          await writerQueued.promise;
        });
        const beforeReturn = statements.length;
        await act(async () => phase('inactive'));
        await readiness.suspend(phase, false, true);
        await act(async () => {
          if (journey === 'locked held writer') {
            protectedDataAvailable = false;
            native({ kind: 'protectedData', available: false });
          }
          phase('active');
          readiness.set({ ...lease });
        });
        expect(statements.slice(beforeReturn)).toEqual([]);
        expect(screen.getByText(file)).toBe(displayedFile);
        expect(screen.getByTestId(memory)).toBe(displayedMemory);
        expect(loadRecentSourceMaterial).toHaveBeenCalledTimes(reads[0]!);
        expect(loadRecentMaterial).toHaveBeenCalledTimes(reads[1]!);
        expect(screen.queryByTestId(error)).toBeNull();
        expect(screen.queryByTestId(retry)).toBeNull();
        if (journey !== 'unsettled held writer') {
          await act(async () => {
            writerFinish.resolve();
            await write;
          });
          expect(screen.getByText(file)).toBe(displayedFile);
          expect(screen.getByTestId(memory)).toBe(displayedMemory);
          expect(loadRecentSourceMaterial).toHaveBeenCalledTimes(reads[0]!);
          expect(loadRecentMaterial).toHaveBeenCalledTimes(reads[1]!);
        }
      } finally {
        writerFinish.resolve();
        await write;
        await view.unmount();
      }
    } finally {
      appState.mockRestore();
      NativeModules.OrotProviderDiagnostics = previousSink;
      AppState.currentState = original;
      fixtureDb.close();
    }
  },
  12_000,
);
