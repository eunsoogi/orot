import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import type { PropsWithChildren } from 'react';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { prepareReportDatabase } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { createNavigationController } from '../../navigation/navigationController';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import {
  completedToolEvent,
  startedToolEvent,
  syntheticTurn,
} from '../../storage/testSupport/toolAppendAttributionFixture';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { RecentMaterialReadinessContext } from '../RecentMaterialReadinessContext';
import { loadRecentSourceMaterial } from '../recentSourceReader';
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
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../recentSourceReader');

const rowId = 'records-recent-source-synthetic-0';

test('attributes Records entry to the shared tool write queue separately from the held model', async () => {
  const previous = AppState.currentState;
  const previousDiagnostics = NativeModules.OrotProviderDiagnostics;
  const trace = jest.fn();
  NativeModules.OrotProviderDiagnostics = {
    enabled: true,
    reportRecentAttempt: trace,
  };
  AppState.currentState = 'active';
  let protectedData = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...recentTestExecution,
    protectedDataAvailable: async () => protectedData,
  });
  const f = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(f.database);
  const storage = createConversationArtifactStorage(database);
  const sessions = createConversationSessions();
  const toolEntered = holdRecentTestPage<void>();
  const toolRelease = holdRecentTestPage<void>();
  const providerEntered = holdRecentTestPage<void>();
  const providerRelease = holdRecentTestPage<void>();
  const props = { ...recentRouteProps(), documentImportService: undefined };
  const lease = { database, isCurrent: () => true };
  const Owner = ({ children }: PropsWithChildren) => (
    <RecentMaterialReadinessContext.Provider value={lease}>
      {children}
    </RecentMaterialReadinessContext.Provider>
  );
  let visibleReadRequested = 0;
  let recordsReadMs = 0;
  jest
    .mocked(loadRecentSourceMaterial)
    .mockImplementation(async (before, options) => {
      const start = (visibleReadRequested = performance.now());
      const rows = await readCommittedRecentSourcePage(
        database,
        before && { id: before.key, createdAt: before.createdAt },
        options?.signal,
        options?.canRetry,
      );
      recordsReadMs = performance.now() - start;
      return rows.map(row => ({ ...row, key: row.id }));
    });
  let view: Awaited<ReturnType<typeof renderRecords>> | undefined;
  let pending: Promise<void> | undefined;
  try {
    await prepareReportDatabase(database);
    const record = healthObservation(
      'synthetic-tool-observation',
      'heart_rate',
      '2026-10-01T00:00:00Z',
    );
    const repo = createRecordRepository(database);
    await repo.put('health_observation', record);
    await repo.put('source_record', {
      ...props.recordings[0]!,
      recordingDurationMs: 120,
    });
    await storage.createSession(
      syntheticTurn.sessionId,
      await storage.currentGeneration(),
    );
    const controller = createNavigationController<AppNavigationRoute>('root');
    view = await renderRecords(
      controller,
      props,
      true,
      Owner,
      undefined,
      undefined,
      'overview',
    );
    const samples = [];
    const select = async (tab: 'overview' | 'records') => {
      const target = 'navigation-tab-' + tab;
      await waitFor(() => expect(screen.getByTestId(target)).toBeEnabled());
      await fireEvent(
        screen.getByTestId('navigation-bar-native-surface'),
        'action',
        { nativeEvent: { id: 'tab-' + tab } },
      );
      await waitFor(() => expect(screen.getByTestId(target)).toBeSelected());
    };
    const enter = async () => {
      visibleReadRequested = 0;
      const start = performance.now();
      await select('records');
      return start;
    };
    const visible = async (start: number) => {
      expect(await screen.findByTestId(rowId)).toBeVisible();
      return {
        visibleMs: performance.now() - start,
        dispatchMs: visibleReadRequested - start,
        recordsReadMs,
      };
    };
    samples.push(await visible(await enter()));
    // The host fallback has no UIKit layout receipt.
    expect(trace.mock.calls.some(([stage]) => stage === 'first_row')).toBe(
      false,
    );
    await select('overview');
    let appendQueued = 0;
    let toolStarted = 0;
    let toolFinished = 0;
    let providerStarted = 0;
    let providerFinished = 0;
    let sqlReadMs = 0;
    let sqlWriteMs = 0;
    let fenceCalls = 0;
    let toolOwnsQueue = false;
    f.observeWorker((query, elapsed) => {
      if (!toolOwnsQueue) return;
      if (query.startsWith('SELECT')) sqlReadMs += elapsed;
      else sqlWriteMs += elapsed;
      if (
        query.includes('FROM json_each(?) i') &&
        query.includes('typed_deletion_markers')
      )
        fenceCalls++;
    });
    f.delayWorker(async () => {
      if (toolOwnsQueue && !toolStarted) {
        toolStarted = performance.now();
        toolEntered.resolve();
        await toolRelease.promise;
      }
    });
    pending = sessions.sendPrompt(1, 'Synthetic request', async () => {
      await storage.appendToolEvent({
        ...syntheticTurn,
        event: startedToolEvent,
      });
      appendQueued = performance.now();
      toolOwnsQueue = true;
      await storage.appendToolEvent(
        completedToolEvent({
          id: record.id,
          revision: fingerprint(record),
        }),
      );
      toolOwnsQueue = false;
      toolFinished = performance.now();
      providerStarted = performance.now();
      providerEntered.resolve();
      await providerRelease.promise;
      providerFinished = performance.now();
      return { status: 'answer', answer: 'Synthetic answer', citations: [] };
    });
    await Promise.race([
      toolEntered.promise,
      pending.then(() => {
        throw new Error('Tool append not reached');
      }),
    ]);
    const activeEntry = await enter();
    const jsScheduled = performance.now();
    await new Promise<void>(resolve => setImmediate(resolve));
    const jsTurnMs = performance.now() - jsScheduled;
    await waitFor(() =>
      expect(visibleReadRequested).toBeGreaterThan(activeEntry),
    );
    expect(screen.queryByTestId(rowId)).toBeNull();
    expect(
      await screen.findByTestId('records-recent-sources-loading'),
    ).toBeVisible();
    await act(async () => toolRelease.resolve());
    samples.push(await visible(activeEntry));
    await providerEntered.promise;
    expect(sessions.getSnapshot().sessions[0]?.pendingMessage).toBeTruthy();
    await select('overview');
    samples.push(await visible(await enter()));
    await select('overview');
    trace.mockClear();
    protectedData = false;
    await enter();
    expect(
      await screen.findByTestId('records-recent-sources-retry'),
    ).toBeVisible();
    expect(screen.queryByTestId(rowId)).toBeNull();
    expect(trace).toHaveBeenCalledWith(
      'admission',
      'unavailable',
      expect.any(Number),
      expect.any(Number),
    );
    expect(trace.mock.calls.some(([stage]) => stage === 'first_row')).toBe(
      false,
    );
    providerRelease.resolve();
    await pending;
    const completed = sessions.getSnapshot().sessions[0];
    expect(completed?.pendingMessage).toBeFalsy();
    expect(completed?.messages).toContainEqual(
      expect.objectContaining({
        role: 'assistant',
        content: 'Synthetic answer',
      }),
    );
    expect(
      (await storage.readToolTurns(syntheticTurn.sessionId))[0]?.toolEvents[0]
        ?.status,
    ).toBe('completed');
    console.info(
      'SYNTHETIC_RECORDS_TOOL_QUEUE',
      JSON.stringify({
        idle: samples[0],
        tool: samples[1],
        provider: samples[2],
        toolAdmissionAndDispatchMs: toolStarted - appendQueued,
        toolWallMsAfterAdmission: toolFinished - toolStarted,
        sqlReadMs,
        sqlWriteMs,
        jsTurnMs,
        providerWaitMs: providerFinished - providerStarted,
        fenceCalls,
      }),
    );
    expect(fenceCalls).toBe(1);
  } finally {
    toolRelease.resolve();
    providerRelease.resolve();
    await pending;
    await view?.unmount();
    sessions.dispose();
    await f.close();
    AppState.currentState = previous;
    NativeModules.OrotProviderDiagnostics = previousDiagnostics;
  }
}, 20_000);
