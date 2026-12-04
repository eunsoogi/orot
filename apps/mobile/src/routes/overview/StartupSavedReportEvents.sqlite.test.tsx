import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import { act, screen, waitFor } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  startedToolEvent,
  syntheticTurn,
} from '../../storage/testSupport/toolAppendAttributionFixture';
import * as summaryRead from './overviewHealthSummaryRead';
import * as possibilityRead from '../../generatedReports/readLatestOwnedPossibility';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

const summaryError = '결과를 준비하지 못했어요.';
const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
// Any per-event existence query: a Summary run or a report artifact row.
const presenceCheck =
  /FROM symptom_summary_runs WHERE id|FROM conversation_artifacts a\s+WHERE a\.id/;
const possibilityEmpty = '아직 이 대화에 저장된 질병 가능성 보고서가 없어요.';

/** Committed product events on a displayed cold-launch preview. Events that
 * cannot affect the shown report keep it without loading or a body read;
 * events that remove or restore it are reflected. */
test.each([
  ['possibility', 'unrelated HealthKit deletion'],
  ['summary', 'unrelated HealthKit deletion'],
  ['possibility', 'cited HealthKit deletion'],
  ['summary', 'cited HealthKit deletion'],
  ['possibility', 'hide and undo'],
  ['predecessor', 'predecessor hidden'],
  ['predecessor', 'tool event during read'],
] as const)('cold saved %s preview follows %s', async (mode, event) => {
  const appState = AppState.currentState;
  const native = NativeModules.ConversationExecutionModule;
  AppState.currentState = 'active';
  NativeModules.ConversationExecutionModule = {
    protectedDataAvailable: async () => true,
    addListener: () => {},
    removeListeners: () => {},
  };
  const scene = installOverviewNativeSceneFixture();
  const controller = new AbortController();
  const actualPossibilityRead = possibilityRead.readLatestOwnedPossibility;
  const summaryReads = jest.spyOn(summaryRead, 'readOverviewHealthSummary');
  const possibilityReads = jest.spyOn(
    possibilityRead,
    'readLatestOwnedPossibility',
  );
  const checks: string[] = [];
  let checking = false;
  const seeded = await seedStartupSavedReport(mode, controller.signal, sql => {
    if (!checking || !presenceCheck.test(sql)) return;
    checks.push(sql);
  });
  const { database, storage } = seeded;
  const repository = createRecordRepository(database);
  const healthKitDelete = (id: string) =>
    act(async () => {
      await commitHealthKitChanges(repository, async writer =>
        Number(await writer.delete('health_observation', id)),
      );
    });
  try {
    summaryReads.mockClear();
    possibilityReads.mockClear();
    if (event === 'tool event during read') {
      // Another conversation's tool call commits after the predecessor edge
      // was found and while that report is being read.
      const generation = await storage.currentGeneration();
      await storage.createSession(syntheticTurn.sessionId, generation);
      possibilityReads.mockImplementation(async (...args) => {
        if (args[1].id === 'selected')
          await storage.appendToolEvent({
            ...syntheticTurn,
            event: startedToolEvent,
          });
        return actualPossibilityRead(...args);
      });
    }
    if (event === 'cited HealthKit deletion' && mode !== 'summary') {
      // The saved report cites a synthetic record from creation on.
      await repository.put(
        'health_observation',
        healthObservation(
          'synthetic-cited',
          'heart_rate',
          '2012-06-01T00:00:00Z',
        ),
      );
      await database.execute(
        "INSERT INTO conversation_artifact_sources SELECT id, 'health_observation', 'synthetic-cited' FROM conversation_artifacts",
      );
    }
    const preview = await mountStartupPreview(database);
    try {
      const shown = () =>
        mode === 'summary'
          ? screen.queryByTestId('health-summary-card')
          : screen.queryByText(answer.observations);
      expect(shown()).toBeVisible();
      const reads = () =>
        summaryReads.mock.calls.length + possibilityReads.mock.calls.length;
      const before = reads();
      const from = preview.states.length;
      if (event.startsWith('unrelated HealthKit deletion')) {
        // A record outside every report, then its HealthKit deletion: the
        // event alone decides, with no existence query, loading or re-read.
        checking = true;
        const record = healthObservation(
          'synthetic-unrelated-2012',
          'heart_rate',
          '2012-01-01T00:00:00Z',
        );
        await act(async () => {
          await repository.put('health_observation', record);
        });
        await healthKitDelete(record.id);
        expect(shown()).toBeVisible();
        expect(preview.states.slice(from)).not.toContain('loading');
        expect(reads()).toBe(before);
        expect(checks).toEqual([]);
      } else if (event === 'cited HealthKit deletion') {
        // Summary: the fixture's in-period record. Possibility: the synthetic
        // record its saved report cites.
        const reported: (ReadonlySet<string> | undefined)[] = [];
        const stop = subscribeLocalSourceDeletion(() => {
          reported.push(sourceDeletionDetailsInDispatch()?.summaryIds);
        });
        await healthKitDelete(
          mode === 'summary' ? 'inside' : 'synthetic-cited',
        );
        stop();
        await waitFor(() => expect(shown()).toBeNull());
        // The committing transaction names the Summary run it removed.
        expect(reported.map(ids => ids?.size)).toEqual([
          mode === 'summary' ? 1 : 0,
        ]);
        if (mode === 'summary') {
          const { rows } = await database.execute(
            'SELECT COUNT(*) AS n FROM symptom_summary_runs',
          );
          expect(Number(rows[0]?.n)).toBe(0);
          // A removed Summary's surviving turn is not readable: actual error.
          expect(await screen.findByText(summaryError)).toBeVisible();
          return;
        }
        expect(screen.getByText(possibilityEmpty)).toBeVisible();
      } else if (event === 'hide and undo') {
        let version = 0;
        await act(async () => {
          version = (await storage.hideSession('selected', 0)) ?? -1;
        });
        expect(version).toBe(1);
        await waitFor(() => expect(shown()).toBeNull());
        await act(async () => {
          await storage.undoHiddenSession('selected', version);
        });
        await waitFor(() => expect(shown()).toBeVisible());
      } else if (event === 'predecessor hidden') {
        await act(async () => {
          await storage.hideSession('selected', 0);
        });
        await waitFor(() => expect(shown()).toBeNull());
        expect(screen.getByText(possibilityEmpty)).toBeVisible();
      } else {
        const { rows } = await database.execute(
          'SELECT COUNT(*) AS n FROM conversation_tool_events WHERE session_id = ?',
          [syntheticTurn.sessionId],
        );
        expect(Number(rows[0]?.n)).toBe(1);
        expect(shown()).toBeVisible();
        // Own (empty) session once, then the predecessor once.
        expect(possibilityReads).toHaveBeenCalledTimes(2);
      }
      expect(screen.queryByText(summaryError)).toBeNull();
      expect(screen.queryByText(possibilityError)).toBeNull();
    } finally {
      await preview.unmount();
    }
  } finally {
    summaryReads.mockRestore();
    possibilityReads.mockRestore();
    controller.abort();
    seeded.close();
    AppState.currentState = appState;
    scene.restore();
    NativeModules.ConversationExecutionModule = native;
  }
});
