import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, NativeModules, Text } from 'react-native';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  createStartupOverviewSettlement,
  useStartupOverviewSplash,
} from '../../appEntry/startupOverviewSettlement';
import {
  StartupOverviewViewReceipts,
  useStartupOverviewGroupReceipt,
  useStartupOverviewSelectionReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import { collectStartupOverviewReceipts } from '../../appEntry/collectStartupOverviewReceipts';
import * as summaryRead from './overviewHealthSummaryRead';
import * as possibilityRead from '../../generatedReports/readLatestOwnedPossibility';
import { StartupOverviewSelectedReportPreparation } from './StartupOverviewReportPreparation';
import { useStartupOverviewReportViews } from './StartupOverviewReportViews';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

const summaryError = '저장한 건강 기록 요약을 불러오지 못했어요.';
const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const summaryEmpty =
  '아직 저장된 건강 기록 요약이 없어요. 기록의 주요 내용을 요약해 만들 수 있어요.';
const possibilityEmpty =
  '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';
const selection = {
  state: 'resolved',
  expects: new Set(['healthSummary', 'possibility'] as const),
} as const;

function ReportViews() {
  useStartupOverviewSelectionReceipt(selection);
  useStartupOverviewGroupReceipt('nextVisit', 'verified-empty');
  useStartupOverviewGroupReceipt('savedVisitQuestions', 'verified-empty');
  useStartupOverviewGroupReceipt('dailySummary', 'verified-empty');
  useStartupOverviewGroupReceipt('ordinary', 'ready');
  const reports = useStartupOverviewReportViews();
  return (
    <>
      {reports.summary}
      {reports.possibility}
    </>
  );
}

/** Cold launch with saved reports while ordinary app work (HealthKit import,
 * conversation and tool-call persistence) commits unrelated rows. A committed
 * unrelated write is not a read failure and must not replace saved content. */
test.each([
  ['possibility', 'write after display'],
  ['summary', 'write after display'],
  ['possibility', 'write during startup read'],
  ['summary', 'write during startup read'],
  ['no session', 'write after display'],
  ['no conversation', 'write after display'],
  ['possibility', 'deletion notice'],
  ['summary', 'deletion notice'],
] as const)(
  'cold saved %s stays readable through an unrelated %s',
  async (mode, timing) => {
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
    const actualSummaryRead = summaryRead.readOverviewHealthSummary;
    const actualPossibilityRead = possibilityRead.readLatestOwnedPossibility;
    const summaryReads = jest.spyOn(summaryRead, 'readOverviewHealthSummary');
    const possibilityReads = jest.spyOn(
      possibilityRead,
      'readLatestOwnedPossibility',
    );
    const seeded = await seedStartupSavedReport(mode, controller.signal);
    const { database } = seeded;
    try {
      await database.execute(
        'CREATE TABLE synthetic_unrelated_import (value INTEGER)',
      );
      summaryReads.mockClear();
      possibilityReads.mockClear();
      const write = (value: number) =>
        database.transaction(async tx => {
          await tx.execute(
            'INSERT INTO synthetic_unrelated_import VALUES (?)',
            [value],
          );
        });
      let writing: Promise<void> | undefined;
      if (timing === 'write during startup read') {
        // Commit an unrelated row inside the startup read window.
        const hook = async <T,>(read: () => Promise<T>) => {
          writing ??= write(1);
          const value = await read();
          await writing;
          return value;
        };
        summaryReads.mockImplementationOnce((...args) =>
          hook(() => actualSummaryRead(...args)),
        );
        possibilityReads.mockImplementationOnce((...args) =>
          hook(() => actualPossibilityRead(...args)),
        );
      }
      const startup = createStartupOverviewSettlement();
      const lease = startup.claim();
      const scope = collectStartupOverviewReceipts(frame => {
        lease?.commit(frame);
      });
      const owner = {
        database,
        isCurrentDatabase: (candidate: typeof database) =>
          candidate === database,
      };
      function Mounted({ floor }: { floor: boolean }) {
        const hold = useStartupOverviewSplash(startup, floor);
        return (
          <StartupOverviewViewReceipts.Provider value={scope}>
            <StartupOverviewSelectedReportPreparation owner={owner}>
              <ReportViews />
            </StartupOverviewSelectedReportPreparation>
            <Text>{hold ? 'held startup' : 'visible overview'}</Text>
          </StartupOverviewViewReceipts.Provider>
        );
      }
      const started = performance.now();
      const view = await render(<Mounted floor />);
      try {
        await waitFor(() => expect(startup.getSnapshot()).toBe('settled'));
        const settledMs = performance.now() - started;
        await view.rerender(<Mounted floor={false} />);
        expect(screen.getByText('visible overview')).toBeVisible();
        if (timing !== 'write during startup read')
          await act(async () => {
            await write(2);
            await write(3);
          });
        if (timing === 'deletion notice')
          await act(async () => {
            // Product deletion paths notify after the commit.
            // Report deletion removes the saved conversation artifact.
            await database.execute('DELETE FROM conversation_artifacts');
            notifyLocalSourceDeleted();
          });
        await act(async () => {
          await writing;
        });
        // Only an actual failed read may produce these alerts.
        expect(screen.queryByText(summaryError)).toBeNull();
        expect(screen.queryByText(possibilityError)).toBeNull();
        const deleted = timing === 'deletion notice';
        if (mode === 'possibility')
          expect(
            await screen.findByText(
              deleted ? possibilityEmpty : answer.observations,
            ),
          ).toBeVisible();
        if (mode === 'summary')
          if (deleted)
            expect(await screen.findByText(summaryEmpty)).toBeVisible();
          else expect(screen.getByTestId('health-summary-card')).toBeVisible();
        if (mode === 'no session' || mode === 'no conversation')
          expect(screen.getByText(possibilityEmpty)).toBeVisible();
        // One startup read per saved widget. Writes never re-run it; only a
        // committed deletion notice reads once more. #3150: another model's
        // conversation is read too (saved reports show whichever model saved
        // them); only an archive without any conversation reads nothing.
        const expected = mode === 'no conversation' ? 0 : deleted ? 2 : 1;
        expect(summaryReads).toHaveBeenCalledTimes(expected);
        expect(possibilityReads).toHaveBeenCalledTimes(expected);
        console.info(
          `startup ${mode} ${timing}: settled ${settledMs.toFixed(0)} ms, ` +
            `summary reads ${summaryReads.mock.calls.length}, ` +
            `possibility reads ${possibilityReads.mock.calls.length}`,
        );
      } finally {
        await view.unmount();
        scope.retire();
        lease?.retire();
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
  },
);
