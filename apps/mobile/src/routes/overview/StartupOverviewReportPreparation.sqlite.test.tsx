import { captureColdOverviewHostTrace } from '../../../test-support/coldOverviewHostTrace';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  Text,
} from 'react-native';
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
test.each(['possibility', 'summary', 'none', 'owner unavailable'] as const)(
  'owned saved reports close one committed startup frame: %s',
  async mode => {
    const finishTrace = captureColdOverviewHostTrace(
      'reports-' + mode.replaceAll(' ', '-'),
    );
    const appState = AppState.currentState;
    const native = NativeModules.ConversationExecutionModule;
    AppState.currentState = 'active';
    const summaryFixture =
      mode === 'summary' ? await overviewHealthSummaryFixture() : undefined;
    const f = summaryFixture ?? (await healthContextFixture());
    let allow = true;
    NativeModules.ConversationExecutionModule = {
      protectedDataAvailable: async () => allow,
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
    try {
      await completeCanonicalLocalStorageSetup(
        database,
        createRecordRepository(database),
        () => true,
      );
      if (mode === 'possibility') {
        const { send, generate } = stockSender(f);
        await store.attachExisting('selected', 0, now);
        const fixture = await render(<Screen store={store} send={send} />);
        await fireEvent.press(
          screen.getByTestId('overview-create-possibility'),
        );
        expect(await screen.findByText(answer.observations)).toBeVisible();
        expect(generate).toHaveBeenCalledTimes(1);
        await fixture.unmount();
        expect(await storage.list('selected')).toMatchObject({ items: [{}] });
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
        const screenOwner = await render(<SeedSummary />);
        try {
          const create = screen.getByTestId(
            'overview-artifact-health-summary-create',
          );
          await waitFor(() => expect(create).toBeEnabled());
          await fireEvent.press(create);
          expect(
            await screen.findByTestId('health-summary-card'),
          ).toBeVisible();
          expect(summaryFixture.synthesize).toHaveBeenCalledTimes(1);
        } finally {
          await screenOwner.unmount();
          seeded.dispose();
        }
      }
      await storage.continuousSession(
        model,
        'synthetic-startup',
        new Date(now).toISOString(),
        controller.signal,
      );
      const startup = createStartupOverviewSettlement();
      const frames = jest.fn();
      const lease = startup.claim();
      const scope = collectStartupOverviewReceipts(frame => {
        frames(frame);
        lease?.commit(frame);
      });
      const owner = {
        database,
        isCurrentDatabase: (candidate: typeof database) =>
          candidate === database && mode !== 'owner unavailable',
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
      const view = await render(<Mounted floor />);
      try {
        expect(screen.getByText('held startup')).toBeVisible();
        await waitFor(() => expect(startup.getSnapshot()).toBe('settled'));
        expect(screen.getByText('held startup')).toBeVisible();
        const possibility =
          mode === 'possibility'
            ? 'ready'
            : mode === 'none' || mode === 'summary'
              ? 'verified-empty'
              : 'unavailable';
        expect(frames).toHaveBeenLastCalledWith(
          expect.objectContaining({
            groups: expect.objectContaining({
              healthSummary:
                mode === 'owner unavailable'
                  ? 'unavailable'
                  : mode === 'summary'
                    ? 'ready'
                    : 'verified-empty',
              possibility,
            }),
          }),
        );
        await view.rerender(<Mounted floor={false} />);
        expect(screen.getByText('visible overview')).toBeVisible();
        expect(screen.queryByTestId('overview-create-possibility')).toBeNull();
        expect(
          screen.queryByTestId('overview-artifact-health-summary-create'),
        ).toBeNull();
        if (mode === 'possibility')
          expect(screen.getByText(answer.observations)).toBeVisible();
        if (summaryFixture) {
          expect(screen.getByTestId('health-summary-card')).toBeVisible();
          expect(summaryFixture.synthesize).toHaveBeenCalledTimes(1);
          // The saved source label shows as an inert chip.
          expect(
            screen.getByTestId(
              'overview-artifact-health-summary-section-0-citation-0',
            ),
          ).toBeDisabled();
        }
        if (mode === 'owner unavailable')
          expect(screen.getAllByRole('alert')).toHaveLength(2);
        await act(async () => {
          allow = false;
          DeviceEventEmitter.emit('ConversationExecutionChanged', {
            kind: 'protectedData',
            available: false,
          });
        });
        if (mode === 'possibility')
          expect(screen.getByText(answer.observations)).toBeVisible();
        else expect(screen.queryByText(answer.observations)).toBeNull();
      } finally {
        await view.unmount();
        scope.retire();
        lease?.retire();
      }
    } finally {
      finishTrace();
      controller.abort();
      store.dispose();
      AppState.currentState = appState;
      scene.restore();
      NativeModules.ConversationExecutionModule = native;
      f.close();
    }
  },
);
