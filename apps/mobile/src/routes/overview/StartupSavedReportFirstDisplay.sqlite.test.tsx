import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, NativeModules, Text } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import * as periods from '../../storage/symptomSummaryPeriods';
import * as possibilityRead from '../../generatedReports/readLatestOwnedPossibility';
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
import { StartupOverviewSelectedReportPreparation } from './StartupOverviewReportPreparation';
import { useStartupOverviewReportViews } from './StartupOverviewReportViews';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(async () => true),
}));

const summaryError = '저장한 건강 기록 요약을 불러오지 못했어요.';
const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const possibilityLoading = '저장한 질병 가능성 보고서를 확인하고 있어요.';
const possibilityEmpty =
  '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';
// Synthetic heart-rate volume inside the cited period.
const periodObservations = 400;

async function withStartupScene<T>(work: () => Promise<T>) {
  const appState = AppState.currentState;
  const native = NativeModules.ConversationExecutionModule;
  AppState.currentState = 'active';
  NativeModules.ConversationExecutionModule = {
    protectedDataAvailable: async () => true,
    addListener: () => {},
    removeListeners: () => {},
  };
  const scene = installOverviewNativeSceneFixture();
  try {
    return await work();
  } finally {
    AppState.currentState = appState;
    scene.restore();
    NativeModules.ConversationExecutionModule = native;
  }
}

/** First display reads the exact committed body without recomputing the
 * cited period's health context. Changes that must hide a saved report are
 * applied when they are written (the Possibility artifact is removed with the
 * changed period or deleted record), so display never needs the full check. */
test.each([
  ['possibility', 'an unchanged cited period'],
  ['possibility', 'a later sample in its cited period'],
  ['summary', 'a later sample in its cited period'],
  ['possibility', 'a deleted cited record'],
] as const)('cold saved %s first display with %s', async (mode, change) =>
  withStartupScene(async () => {
    const controller = new AbortController();
    const recompute = jest.spyOn(periods, 'assertSummaryPeriodCurrent');
    const seeded = await seedStartupSavedReport(
      mode,
      controller.signal,
      undefined,
      { periodObservations },
    );
    const { database } = seeded;
    const repository = createRecordRepository(database);
    try {
      if (change === 'a later sample in its cited period') {
        // Imported after the report was saved; the period revision changes.
        await repository.put('health_observation', {
          ...healthObservation(
            'synthetic-later-sample',
            'heart_rate',
            '2026-10-03T12:00:00Z',
          ),
          ingestedAt: '2026-10-06T00:00:00Z',
        });
      } else if (change === 'a deleted cited record') {
        // The saved report cites this record; HealthKit then deletes it.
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
        await commitHealthKitChanges(repository, async writer =>
          Number(await writer.delete('health_observation', 'synthetic-cited')),
        );
      }
      recompute.mockClear();
      const preview = await mountStartupPreview(database);
      try {
        // #3142: a later sample only changes the period aggregate; the saved
        // Possibility stays. A deleted directly cited record still withdraws it.
        if (mode === 'possibility' && change === 'a deleted cited record') {
          // Withdrawn evidence never reaches the screen, and
          // absence is verified rather than reported as a failure.
          expect(screen.queryByText(answer.observations)).toBeNull();
          expect(await screen.findByText(possibilityEmpty)).toBeVisible();
        } else if (mode === 'summary') {
          expect(screen.getByTestId('health-summary-card')).toBeVisible();
        } else {
          expect(screen.getByText(answer.observations)).toBeVisible();
        }
        expect(screen.queryByText(summaryError)).toBeNull();
        expect(screen.queryByText(possibilityError)).toBeNull();
        // No whole-period health context recomputation on first display.
        expect(recompute).not.toHaveBeenCalled();
      } finally {
        await preview.unmount();
      }
    } finally {
      recompute.mockRestore();
      controller.abort();
      seeded.close();
    }
  }),
);

const both = {
  state: 'resolved',
  expects: new Set(['healthSummary', 'possibility'] as const),
} as const;

function ReportViews() {
  useStartupOverviewSelectionReceipt(both);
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

/** The saved Summary shows as soon as its own read settles, while the
 * sibling Possibility read is still running; the splash still waits for both. */
test.each(['settles', 'fails', 'owner changes'] as const)(
  'a slow sibling Possibility read %s without holding the saved Summary',
  async outcome =>
    withStartupScene(async () => {
      const controller = new AbortController();
      const seeded = await seedStartupSavedReport('summary', controller.signal);
      const { database } = seeded;
      const actual = possibilityRead.readLatestOwnedPossibility;
      let release!: () => void;
      const held = new Promise<void>(resolve => {
        release = resolve;
      });
      const reads = jest
        .spyOn(possibilityRead, 'readLatestOwnedPossibility')
        .mockImplementation(async (...args) => {
          await held;
          if (outcome === 'fails')
            throw new Error('Synthetic Possibility read failure');
          return actual(...args);
        });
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
      function Mounted() {
        const hold = useStartupOverviewSplash(startup, false);
        return (
          <StartupOverviewViewReceipts.Provider value={scope}>
            <StartupOverviewSelectedReportPreparation owner={owner}>
              <ReportViews />
            </StartupOverviewSelectedReportPreparation>
            <Text>{hold ? 'held startup' : 'visible overview'}</Text>
          </StartupOverviewViewReceipts.Provider>
        );
      }
      const view = await render(<Mounted />);
      try {
        expect(await screen.findByTestId('health-summary-card')).toBeVisible();
        // A read still open after the shared delay shows its loading line.
        expect(await screen.findByText(possibilityLoading)).toBeVisible();
        expect(reads).toHaveBeenCalledTimes(1);
        // Independent content does not release the splash early.
        expect(startup.getSnapshot()).toBe('waiting');
        expect(screen.getByText('held startup')).toBeVisible();
        if (outcome === 'owner changes') {
          // A provider selection change retires the startup owner: the
          // already shown Summary is withdrawn, never left as stale content.
          await act(async () => {
            await providerSelectionStore.clear();
          });
          await waitFor(() =>
            expect(screen.queryByTestId('health-summary-card')).toBeNull(),
          );
          expect(screen.getByText(summaryError)).toBeVisible();
          expect(await screen.findByText(possibilityError)).toBeVisible();
        }
        await act(async () => release());
        await waitFor(() => expect(startup.getSnapshot()).toBe('settled'));
        if (outcome === 'settles') {
          expect(screen.getByTestId('health-summary-card')).toBeVisible();
          expect(await screen.findByText(possibilityEmpty)).toBeVisible();
        } else if (outcome === 'fails') {
          // A failed sibling is an actual error, scoped to that widget.
          expect(screen.getByTestId('health-summary-card')).toBeVisible();
          expect(await screen.findByText(possibilityError)).toBeVisible();
        } else {
          expect(screen.queryByTestId('health-summary-card')).toBeNull();
        }
      } finally {
        await view.unmount();
        scope.retire();
        lease?.retire();
        reads.mockRestore();
        controller.abort();
        seeded.close();
      }
    }),
);
