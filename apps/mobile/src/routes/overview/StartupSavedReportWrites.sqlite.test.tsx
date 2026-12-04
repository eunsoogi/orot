import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules, Text } from 'react-native';
import { getGenericPassword, STORAGE_TYPE } from 'react-native-keychain';
import { createRecordRepository } from '@orot/storage';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { useOverviewHealthSummaryArtifact } from './useOverviewHealthSummaryArtifact';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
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
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import { StartupOverviewSelectedReportPreparation } from './StartupOverviewReportPreparation';
import { useStartupOverviewReportViews } from './StartupOverviewReportViews';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

const summaryError = '결과를 준비하지 못했어요.';
const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const possibilityEmpty = '아직 이 대화에 저장된 질병 가능성 보고서가 없어요.';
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
] as const)(
  'cold saved %s stays readable through an unrelated %s',
  async (mode, timing) => {
    const appState = AppState.currentState;
    const native = NativeModules.ConversationExecutionModule;
    AppState.currentState = 'active';
    const summaryFixture =
      mode === 'summary' ? await overviewHealthSummaryFixture() : undefined;
    const f = summaryFixture ?? (await healthContextFixture());
    NativeModules.ConversationExecutionModule = {
      protectedDataAvailable: async () => true,
      addListener: () => {},
      removeListeners: () => {},
    };
    const scene = installOverviewNativeSceneFixture();
    installProtection(mode === 'summary');
    const model =
      mode === 'summary'
        ? { providerId: apple.provider.id, modelId: apple.modelId }
        : { providerId: 'sample', modelId: 'sample' };
    jest.mocked(getGenericPassword).mockResolvedValue({
      service: 'com.orot.mobile.provider-selection.v1',
      username: 'provider-selection',
      password: JSON.stringify(model),
      storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
    });
    const { database, storage, newStore, Screen } = await openFixture(f);
    const controller = new AbortController();
    const store = newStore();
    const actualSummaryRead = summaryRead.readOverviewHealthSummary;
    const actualPossibilityRead = possibilityRead.readLatestOwnedPossibility;
    const summaryReads = jest.spyOn(summaryRead, 'readOverviewHealthSummary');
    const possibilityReads = jest.spyOn(
      possibilityRead,
      'readLatestOwnedPossibility',
    );
    try {
      await completeCanonicalLocalStorageSetup(
        database,
        createRecordRepository(database),
        () => true,
      );
      await database.execute(
        'CREATE TABLE synthetic_unrelated_import (value INTEGER)',
      );
      if (mode === 'possibility') {
        const { send } = stockSender(f);
        await store.attachExisting('selected', 0, now);
        const seed = await render(<Screen store={store} send={send} />);
        await fireEvent.press(
          screen.getByTestId('overview-create-possibility'),
        );
        expect(await screen.findByText(answer.observations)).toBeVisible();
        await seed.unmount();
      }
      if (summaryFixture) {
        const seeded = createConversationSessions(
          summaryFixture.services.conversationSessionOptions!(),
        );
        function SeedSummary() {
          return (
            useOverviewHealthSummaryArtifact({
              active: true,
              store: seeded,
              services: summaryFixture!.services,
              openStorage: summaryFixture!.openStorage,
              onOpenSource: jest.fn(),
              onLinkError: jest.fn(),
            }) ?? null
          );
        }
        await seeded.synchronizeModel();
        const seed = await render(<SeedSummary />);
        try {
          const create = screen.getByTestId(
            'overview-artifact-health-summary-create',
          );
          await waitFor(() => expect(create).toBeEnabled());
          await fireEvent.press(create);
          expect(
            await screen.findByTestId('health-summary-card'),
          ).toBeVisible();
        } finally {
          await seed.unmount();
          seeded.dispose();
        }
      }
      // 'no session': the archive holds only another model's conversation.
      // 'no conversation': nothing was ever saved, so no pointer table exists.
      if (mode !== 'no conversation')
        await storage.continuousSession(
          mode === 'no session'
            ? { providerId: 'other', modelId: 'other' }
            : model,
          'synthetic-startup',
          new Date(now).toISOString(),
          controller.signal,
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
        if (timing === 'write after display')
          await act(async () => {
            await write(2);
            await write(3);
          });
        await act(async () => {
          await writing;
        });
        // Only an actual failed read may produce these alerts.
        expect(screen.queryByText(summaryError)).toBeNull();
        expect(screen.queryByText(possibilityError)).toBeNull();
        if (mode === 'possibility')
          expect(screen.getByText(answer.observations)).toBeVisible();
        if (mode === 'summary')
          expect(screen.getByTestId('health-summary-card')).toBeVisible();
        if (mode === 'no session' || mode === 'no conversation')
          expect(screen.getByText(possibilityEmpty)).toBeVisible();
        // One startup read per selected widget: writes do not re-run it.
        expect(summaryReads.mock.calls.length).toBeLessThanOrEqual(1);
        expect(possibilityReads.mock.calls.length).toBeLessThanOrEqual(1);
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
      store.dispose();
      AppState.currentState = appState;
      scene.restore();
      NativeModules.ConversationExecutionModule = native;
      f.close();
    }
  },
);
