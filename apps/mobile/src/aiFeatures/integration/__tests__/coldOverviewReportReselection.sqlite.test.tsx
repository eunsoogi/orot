import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../../ragConversation/ConversationSessionsContext';
import {
  OverviewOwnedArtifacts,
  useOverviewOwnedTemplates,
} from '../../../routes/overview/OverviewOwnedArtifacts';
import { expectPossibilityUndecided } from '../../../routes/overview/testSupport/overviewPossibilityArchiveSetupFixture';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { syntheticAnthropicKey } from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { todayIdentity } from '../dailyReportTodayIdentity';
import { createAiFeatureServices } from '../featureServices';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import {
  activeConversationExecution,
  coldOverviewReportWire,
  expectSingleReportMetadataGet,
  first,
  installColdOverviewReportScene,
  next,
  vendor,
} from '../testSupport/coldOverviewReportWire';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import {
  reportRoundTripData,
  seedReportObservation,
} from '../testSupport/dailyReportRoundTripData';

let mockDb: SqlDatabase | undefined;
jest.mock(
  '../../../storage/deviceKeychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../../storage/secureDatabase', () => ({
  ...require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDb,
  ),
}));
jest.mock('../../../providers/apiKey/nativeApiHttpStream', () =>
  require('../testSupport/anthropicReportSurfaceWire').syntheticReportStreamModule(),
);

const isCurrent = () => true;
const ownership = { isCurrent, subscribe: () => () => {} };
const daily = 'overview-artifact-daily-report-create';
const possibility = 'overview-create-possibility';

function Widgets() {
  const widgets = useOverviewOwnedTemplates();
  return (
    <>
      {widgets.daily}
      {widgets.possibility}
    </>
  );
}

test.each([
  ['authorize', ''],
  ['deny', ''],
  ['authorize', ' pressed during the earlier check'],
  ['deny', ' pressed during the earlier check'],
] as const)(
  'the same mounted Overview prepares a newly selected report model, then can %s its real Daily request%s',
  async (decision, early) => {
    const oldPhase = AppState.currentState;
    AppState.currentState = 'active';
    const f = openFinalSaveSqlite(true);
    mockDb = f.database;
    const native = installColdOverviewReportScene();
    activeConversationExecution();
    const { stale, live, release, load } = coldOverviewReportWire();
    const reportPosts = () =>
      [...live.requests, ...live.streams].filter(
        request => request.method === 'POST',
      );
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await apiKeyCredentialStore(vendor).saveKey(syntheticAnthropicKey);
      await providerSelectionStore.save(first);
      await prepareBorrowedDatabase(f.database);
      const repository = await seedReportObservation(f.database);
      await initializeMemoryOnlyTempStore(f.database);
      const data = reportRoundTripData(f.database, repository);
      const storage = createConversationArtifactStorage(f.database);
      const isDaily = (request: OutboundProcessingRequest) =>
        request.providerId === next.providerId &&
        request.modelId === next.modelId &&
        request.consentScope?.purpose === 'daily_report' &&
        request.consentScope?.policyVersion === 'daily-report-analysis-v2' &&
        request.payload.responseFormat?.name === 'task_response';
      // The optional opening and all other payloads have no synthetic grant.
      const consent = dailyTestConsent(async request =>
        decision === 'authorize' && isDaily(request)
          ? ('authorized' as const)
          : ('renewal_required' as const),
      );
      const { authorize } = consent;
      const services = createAiFeatureServices(consent, {
        loadLocalData: async () => data,
        selectedAi: { loadReportApiKeyOption: load },
      });
      const options = services.conversationSessionOptions();
      let store!: ConversationSessions;
      function Dashboard({ shown }: { shown: boolean }) {
        store = useConversationSessions();
        return shown ? (
          <OverviewOwnedArtifacts
            services={services}
            prepare={undefined}
            onOpenSource={() => {}}
            isCurrent={isCurrent}
            retainedPresentation={isCurrent}
            ownership={ownership}
          >
            <Widgets />
          </OverviewOwnedArtifacts>
        ) : null;
      }
      const scene = (shown: boolean) => (
        <ConversationSessionsProvider options={options}>
          <Dashboard shown={shown} />
        </ConversationSessionsProvider>
      );
      const identity = todayIdentity();
      if (!identity || !services.dailyReport)
        throw Error('Expected the actual Daily route for this day');
      const report = services.dailyReport;
      view = await render(scene(false));
      await act(async () => {
        await store.synchronizeModel();
      });
      const mountedStore = store;
      await view.rerender(scene(true));
      await waitFor(() => expect(stale.requests).toHaveLength(1));
      expect(
        await repository.get('health_observation', reportObservation.id),
      ).not.toBeNull();
      expect(store.savedReportLease(store.getSnapshot().activeId)).toBeFalsy();
      expectPossibilityUndecided();
      expect((await report.lookup(identity)).status).toBe('missing');
      if (early) {
        await waitFor(() => expect(screen.getByTestId(daily)).toBeEnabled());
        await fireEvent.press(screen.getByTestId(daily));
        expect(screen.getByTestId(daily)).toBeBusy();
      }
      expect(live.streams).toEqual([]);
      expect(authorize).not.toHaveBeenCalled();

      // Replace the saved choice while A's legitimate response is outstanding.
      // Neither remount the Overview nor invoke its report lease retry directly.
      await act(async () => {
        await providerSelectionStore.save(next);
        await store.synchronizeModel(true);
        release.resolve();
      });
      expect(store).toBe(mountedStore);
      expect(await providerSelectionStore.load()).toEqual(next);
      if (!early) {
        await waitFor(() => {
          expect(screen.getByTestId(possibility)).toBeEnabled();
          const { activeId } = store.getSnapshot();
          expect(store.savedReportLease(activeId)).toBeTruthy();
        });
        expectSingleReportMetadataGet(live.requests, next.modelId);
        expect(await storage.listCompletionIdentities()).toEqual([]);
        expect(authorize).not.toHaveBeenCalled();
        expect(live.streams).toEqual([]);

        expect(screen.getByTestId(daily)).toBeEnabled();
        await fireEvent.press(screen.getByTestId(daily));
      }
      await waitFor(() =>
        expect(authorize.mock.calls.some(([request]) => isDaily(request))).toBe(
          true,
        ),
      );
      if (decision === 'authorize') {
        await waitFor(async () =>
          expect(await report.lookup(identity)).toMatchObject({
            status: 'saved',
            context: {
              provider: next,
              sourceSnapshot: {
                records: expect.arrayContaining([
                  expect.objectContaining({
                    source: 'health_observation',
                    recordId: reportObservation.id,
                  }),
                ]),
              },
            },
          }),
        );
        await waitFor(async () =>
          expect(await storage.listCompletionIdentities()).toHaveLength(1),
        );
        const posts = reportPosts();
        expect(posts).toHaveLength(1);
        expect(JSON.parse(posts[0]!.body!)).toMatchObject({
          model: next.modelId,
        });
      } else {
        await waitFor(() => {
          const snapshot = store.getSnapshot();
          expect(
            snapshot.sessions.find(row => row.id === snapshot.activeId),
          ).toMatchObject({
            busy: false,
            preparingSend: false,
          });
        });
        expect((await report.lookup(identity)).status).toBe('missing');
        expect(await storage.listCompletionIdentities()).toEqual([]);
        expect(reportPosts()).toEqual([]);
      }
      expectSingleReportMetadataGet(stale.requests, first.modelId);
    } finally {
      release.resolve();
      await view?.unmount();
      await providerSelectionStore.clear();
      jest.mocked(conversationExecutionNative).mockReset();
      native.restore();
      mockDb = undefined;
      f.close();
      AppState.currentState = oldPhase;
    }
  },
);
