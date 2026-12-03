import { useIsFocused } from '@react-navigation/native';
import { open, type DB } from '@op-engineering/op-sqlite';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, NativeModules, type AppStateStatus } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  openLocalAgentMemoryDatabase,
  readIsolatedOverview,
} from '../../storage/secureDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createSecureOverviewReader } from '../../storage/secureOverviewReader';
import OverviewRoute from '../OverviewRoute';
import { saveOverviewMetricSelection } from './metricSelection';
import {
  deferOverviewDisplaySteps,
  gate,
  readonlyOpen,
  seed,
} from './testSupport/overviewReadOnlySnapshotFixture';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(),
}));
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-only',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative');

test.each(['healthy', 'native denial', 'terminal settlement'] as const)(
  'mounted ordinary Overview uses no unprotected fallback: %s',
  async mode => {
    jest.clearAllMocks();
    const f = openOpSqliteFileQueue();
    const db = guardedNativeDatabase(f.database) as unknown as DB;
    const before = AppState.currentState;
    AppState.currentState = 'active';
    const listeners = new Set<(next: AppStateStatus) => void>();
    const appState = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_, fn) => {
        listeners.add(fn);
        return {
          remove: () => {
            listeners.delete(fn);
          },
        };
      });
    function phase(next: AppStateStatus) {
      AppState.currentState = next;
      listeners.forEach(fn => fn(next));
    }
    const pre = gate(),
      preReleased = gate(),
      held = gate(),
      releaseWriter = gate();
    const oldModule = NativeModules.ConversationExecutionModule;
    let available = true;
    const protection = jest.fn(async () => available);
    NativeModules.ConversationExecutionModule = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      protectedDataAvailable: protection,
      encounterProtectedDataGeneration: async () =>
        '00000000-0000-4000-8000-000000000001',
    };
    jest.mocked(useIsFocused).mockReturnValue(true);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      currentPhase: () =>
        AppState.currentState === 'active' ? 'active' : 'background',
      bridgeAvailable: true,
      begin: async () => false,
      end() {},
      isActive: async () => false,
      protectedDataAvailable: protection,
      subscribe: () => () => {},
    });
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db);
    jest.mocked(open).mockImplementation(() => {
      const reader = readonlyOpen(f.filename, () => {});
      return {
        ...reader,
        closeOwnedPhysical: async () => reader.close(),
      } as unknown as DB;
    });
    const isolated = createSecureOverviewReader(
      async () => undefined,
      () => db,
      async () => 'synthetic-test-key',
      'synthetic.sqlite',
    );

    const { releaseSteps, readDisplaySteps } = deferOverviewDisplaySteps(
      isolated.readDisplaySteps,
    );
    Object.assign(readIsolatedOverview, { readDisplaySteps });
    let isolatedFailure: unknown;
    let admittedFallbackQueries = 0;
    let writerQueries = 0;
    f.observeSubmit(sql => {
      writerQueries++;
      if (sql === 'SELECT temp_store FROM pragma_temp_store')
        admittedFallbackQueries++;
    });
    jest.mocked(readIsolatedOverview).mockImplementation(async (...args) => {
      if (jest.mocked(readIsolatedOverview).mock.calls.length === 1) {
        pre.release();
        await preReleased.reached;
      }
      try {
        return await isolated(...args);
      } catch (failure) {
        isolatedFailure = failure;
        throw failure;
      }
    });
    let writing: Promise<void> | undefined;
    const observationDate = (beforeDays: number) =>
      new Date(Date.now() - beforeDays * 86_400_000).toISOString();
    try {
      await f.database.execute('PRAGMA journal_mode=WAL');
      await f.database.execute('PRAGMA temp_store=MEMORY');
      const repo = await seed(f.database);
      await saveOverviewMetricSelection(repo, ['sleep', 'steps']);
      for (const n of [1, 9]) {
        await repo.put('health_observation', {
          ...healthObservation('steps-' + n, 'step_count', observationDate(n)),
          ingestedAt: new Date().toISOString(),
        });
      }
      await repo.put('health_observation', {
        ...healthObservation(
          'sleep-1',
          'HKCategoryTypeIdentifierSleepAnalysis',
          observationDate(2),
          'healthkit',
          'imported',
          new Date(Date.parse(observationDate(2)) + 28_800_000).toISOString(),
        ),
        ingestedAt: new Date().toISOString(),
      });
      const view = await render(
        <OverviewRoute
          appointment={null}

          appointmentState="ready"
          onPrepareVisit={() => {}}
          onOpenSchedule={() => {}}
          onEditMetricSelection={() => {}}
        />,
      );
      await pre.reached;
      await act(() => phase('background'));
      preReleased.release();
      if (mode === 'terminal settlement') {
        f.observeControl(sql => {
          if (sql === 'COMMIT;')
            throw new Error('Synthetic commit acknowledgement lost');
        });
      }
      writing = db.transaction(async tx => {
        await tx.execute('CREATE TABLE synthetic_epoch_write(id INTEGER)');
        held.release();
        await releaseWriter.reached;
      });
      const writerResult = Promise.allSettled([writing]);
      await held.reached;
      await act(() => phase('active'));
      await waitFor(() =>
        expect(protection.mock.calls.length).toBeGreaterThanOrEqual(3),
      );
      expect(open).not.toHaveBeenCalled();
      expect(screen.queryByTestId('overview-metric-summary-steps')).toBeNull();
      const priorChecks = protection.mock.calls.length;
      available = mode !== 'native denial';
      await act(async () => {
        releaseWriter.release();
        await writerResult;
        f.observeControl();
      });
      if (mode === 'healthy') {
        expect(
          await screen.findByTestId('overview-metric-summary-steps'),
        ).toBeVisible();
        expect(
          await screen.findByTestId('overview-metric-summary-sleep'),
        ).toBeVisible();
        expect(open).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('overview-recent-change-steps')).toBeNull();
        // A settled chart must enrich Steps without borrowing the writer.
        const writerConnections = jest.mocked(openLocalAgentMemoryDatabase).mock
          .calls.length;
        const submitted = writerQueries;
        await act(async () => releaseSteps.release());
        expect(
          await screen.findByTestId('overview-recent-change-steps'),
        ).toBeVisible();
        expect(protection.mock.calls.length).toBeGreaterThan(priorChecks);
        expect(jest.mocked(readIsolatedOverview)).toHaveBeenCalledTimes(2);
        expect(readDisplaySteps).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(2);
        expect(openLocalAgentMemoryDatabase).toHaveBeenCalledTimes(
          writerConnections,
        );
        expect(writerQueries).toBe(submitted);
      } else {
        if (mode === 'native denial')
          await waitFor(() =>
            expect(protection.mock.calls.length).toBeGreaterThan(priorChecks),
          );
        else
          await waitFor(() =>
            expect(isolatedFailure).toEqual(
              new Error('Protected Overview read unavailable.'),
            ),
          );
        expect(open).not.toHaveBeenCalled();
        expect(readDisplaySteps).not.toHaveBeenCalled();
        expect(
          screen.queryByTestId('overview-metric-summary-steps'),
        ).toBeNull();
      }
      expect(admittedFallbackQueries).toBe(0);
      await view.unmount();
    } finally {
      preReleased.release();
      releaseWriter.release();
      releaseSteps.release();
      await Promise.allSettled([writing]);
      appState.mockRestore();
      AppState.currentState = before;
      NativeModules.ConversationExecutionModule = oldModule;
      await f.close();
    }
  },
);
