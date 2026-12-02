import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { AppState, ScrollView, type AppStateStatus } from 'react-native';
import type { RecentMaterialReadyLease } from '../../generatedReports/certifiedRecentMaterialPage';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { loadRecentSourceMaterial } from '../recentSourceReader';
import { captureRecentReadiness } from '../testSupport/recentRecordsRetainedPaintTestSupport';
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
jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(async () => []),
}));
jest.mock('../recentSourceReader', () => ({
  loadRecentSourceMaterial: jest.fn(),
  readSelectedRecentRecording: jest.fn(),
}));

test.each([
  ['preview', 'restore'],
  ['preview', 'drag'],
  ['all', 'restore'],
  ['all', 'drag'],
] as const)(
  'Records %s keeps newest-first data and resolves a foreground %s',
  async (mode, gesture) => {
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const listeners = new Set<(value: AppStateStatus) => void>();
    const app = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_, listener) => {
        if (_ === 'change') listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      });
    const phase = (value: AppStateStatus) => {
      AppState.currentState = value;
      for (const listener of [...listeners]) listener(value);
    };
    const probe = jest.fn(async () => AppState.currentState === 'active');
    jest.mocked(conversationExecutionNative).mockReturnValue({
      ...recentTestExecution,
      currentPhase: () =>
        AppState.currentState === 'active' ? 'active' : 'background',
      protectedDataAvailable: probe,
    });
    const scrollTo = jest
      .spyOn(ScrollView.prototype, 'scrollTo')
      .mockImplementation(() => undefined);
    const sqlite = openInterleavableRecentSourceDatabase();
    const database = guardedNativeDatabase(sqlite.database);
    const lease: RecentMaterialReadyLease = { database, isCurrent: () => true };
    const readiness = captureRecentReadiness(lease);
    const entered = holdRecentTestPage<void>();
    const release = holdRecentTestPage<void>();
    let hold = false;
    try {
      await runMigrations(database);
      await new SqlCipherAgentMemoryStorage(database).append({
        id: 'synthetic-old-memory',
        text: 'Synthetic local Memory body',
        vector: new Float32Array([1]),
        tags: [],
        entities: [],
        importance: 0.5,
        createdAt: Date.parse('2026-10-01T02:00:00Z'),
        reinforcements: 0,
        meta: {
          memoryKey: 'synthetic-old-memory',
          kind: 'preference',
          provenance: { sourceIds: [], reviewState: 'user_confirmed' },
        },
      });
      const repository = createRecordRepository(database);
      for (let day = 1; day <= 10; day++)
        await repository.put('source_record', {
          id: String(day),
          sourceKind: 'medical_document',
          title: `Synthetic document ${day}`,
          ingestedAt: `2026-11-${String(day).padStart(2, '0')}T02:00:00Z`,
          provenance: { origin: 'imported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
        });
      jest
        .mocked(loadRecentSourceMaterial)
        .mockImplementation(async (before, options) => {
          if (hold) {
            entered.resolve();
            await release.promise;
          }
          return (
            await readCommittedRecentSourcePage(
              database,
              before && { id: before.key, createdAt: before.createdAt },
              options?.signal,
              options?.canRetry,
            )
          ).map(row => ({ ...row, key: row.id }));
        });
      const controller = createNavigationController<AppNavigationRoute>('root');
      const view = await renderRecords(
        controller,
        { ...recentRouteProps(), documentImportService: undefined },
        'app-default',
        readiness.Wrapper,
      );
      try {
        if (mode === 'all')
          await fireEvent.press(
            await screen.findByTestId('records-recent-view-all'),
          );
        await screen.findByText('Synthetic document 10');
        const docs = () =>
          screen
            .getAllByText(/^Synthetic document /)
            .map(node => node.props.children);
        const expected = Array.from(
          { length: mode === 'all' ? 10 : 5 },
          (_, i) => `Synthetic document ${10 - i}`,
        );
        expect(docs()).toEqual(expected);
        expect(screen.queryByTestId('records-recent-sources-error')).toBeNull();
        const viewport = screen.getByTestId('navigation-route-scroll');
        const offset = (y: number) => ({
          nativeEvent: { contentOffset: { x: 0, y } },
        });
        await fireEvent.scroll(viewport, offset(420));
        await readiness.suspend(phase, false, true);
        expect(screen.queryByText('Synthetic document 10')).toBeNull();
        hold = true;
        await act(async () => {
          phase('active');
          readiness.set(lease);
        });
        await entered.promise;
        if (gesture === 'drag') {
          // The real scroll host is already available while the returning feed
          // proves its rows. That new user's gesture supersedes the old offset.
          await fireEvent(viewport, 'scrollBeginDrag', offset(420));
          await fireEvent.scroll(viewport, offset(0));
        }
        expect(scrollTo).not.toHaveBeenCalled();
        await act(async () => release.resolve());
        await screen.findByText('Synthetic document 10');
        expect(docs()).toEqual(expected);
        expect(screen.getByTestId('navigation-route-scroll')).toBe(viewport);
        if (gesture === 'restore')
          await waitFor(() =>
            expect(scrollTo).toHaveBeenCalledWith({
              x: 0,
              y: 420,
              animated: false,
            }),
          );
        else {
          // Drain the actual frame queued by proof completion before asserting no scroll.
          await act(
            async () =>
              new Promise<void>(resolve =>
                requestAnimationFrame(() => resolve()),
              ),
          );
          expect(scrollTo).not.toHaveBeenCalled();
        }
      } finally {
        release.resolve();
        await view.unmount();
      }
    } finally {
      scrollTo.mockRestore();
      app.mockRestore();
      AppState.currentState = originalPhase;
      sqlite.close();
    }
  },
  20000,
);
