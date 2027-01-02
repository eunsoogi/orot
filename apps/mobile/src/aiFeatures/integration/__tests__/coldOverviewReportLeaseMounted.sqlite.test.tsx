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
import type { SqlDatabase } from '@orot/storage';
import { createRecordRepository } from '@orot/storage';
import { installNativeModule } from '../../../../test-support/installNativeModule';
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
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { loadReportApiKeyOption } from '../../../providers/apiKey/reportApiKeySelection';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { captureNativeConversationSelectionWitness } from '../conversationNativeSelectionWitness';
import { resolveSelectedAiProvider } from '../provider';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';
import { localData } from '../testSupport/featureServiceFixtures';
import {
  createAiFeatureServices,
  type AiFeatureServices,
} from '../featureServices';

let mockDb: SqlDatabase | undefined;
jest.mock(
  '../../../storage/deviceKeychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../../storage/secureDatabase', () => ({
  ...require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
  openLocalAgentMemoryDatabase: async () => {
    if (!mockDb) throw Error('Expected mounted synthetic owner');
    return mockDb;
  },
  isCurrentLocalAgentMemoryDatabase: (database: SqlDatabase) =>
    mockDb === database,
}));

const vendor = apiKeyProviderDescriptor('anthropic-api')!;
const modelId = 'claude-synthetic-overview-lease';
const choice = { providerId: vendor.id, modelId };
const trueOwner = () => true;
const route = { isCurrent: trueOwner, subscribe: () => () => {} };
const noAction = () => {};
const buttons = [
  ['daily-report', 'overview-artifact-daily-report-create'],
  ['possibilities', 'overview-create-possibility'],
  ['retired', undefined],
] as const;

function Widgets() {
  const owned = useOverviewOwnedTemplates();
  return (
    <>
      {owned.daily}
      {owned.possibility}
    </>
  );
}

test.each(buttons)(
  'cold owned Overview mounts and sends %s without admitting ordinary text',
  async (kind, button) => {
    const priorPhase = AppState.currentState;
    AppState.currentState = 'active';
    const f = openFinalSaveSqlite(true);
    mockDb = f.database;
    const restore = installNativeModule('ConversationExecutionModule', {
      protectedDataAvailable: async () => true,
      encounterProtectedDataGeneration: async () =>
        'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc',
      addListener() {},
      removeListeners() {},
    });
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      begin: async () => true,
      isActive: async () => true,
      end: () => {},
      subscribe: () => () => {},
    });
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await apiKeyCredentialStore(vendor).saveKey(syntheticAnthropicKey);
      await providerSelectionStore.save(choice);
      await prepareReportDatabase(f.database);
      const storedAt = new Date().toISOString();
      await createRecordRepository(f.database).put('health_observation', {
        ...reportObservation,
        id: 'today-metadata-anchor',
        effectiveAt: storedAt,
        recordedAt: storedAt,
        ingestedAt: storedAt,
      });
      await initializeMemoryOnlyTempStore(f.database);
      const storage = createConversationArtifactStorage(f.database);
      const http = syntheticApiHttp({
        status: 200,
        json: syntheticAnthropicModel(modelId, {
          max_tokens: 18_765,
          max_input_tokens: 64_000,
        }),
      });
      const authorize = jest.fn(async () => 'renewal_required' as const);
      const gate = Promise.withResolvers<void>();
      const app = createAiFeatureServices(
        { authorize },
        {
          selectedAi: {
            loadReportApiKeyOption: (descriptor, selected, options) =>
              loadReportApiKeyOption(descriptor, selected, {
                ...options,
                transport: async (request, signal) => {
                  const response = await http.transport(request, signal);
                  if (kind === 'retired') await gate.promise;
                  return response;
                },
              }),
          },
          loadLocalData: async () => ({
            ...localData([]).data,
            openConversationArtifactStorage: async () => storage,
          }),
        },
      );
      // Model/service success is tested separately. This witness uses the real
      // button, store, lease and active request without any transport POST.
      const send = jest.fn<
        ReturnType<AiFeatureServices['sendRagMessage']>,
        Parameters<AiFeatureServices['sendRagMessage']>
      >(async (...args) => {
        const observer = args[3];
        expect(observer?.expectedConversationModel).toMatchObject(choice);
        expect(observer?.retentionSession?.id).toBeDefined();
        // A report button never opens the template routing of typed text.
        expect(observer?.modelTemplateAdmission).toBeUndefined();
        const { rows } = await f.database.execute(
          "SELECT id FROM conversation_requests WHERE status = 'active'",
        );
        expect(rows).toEqual([{ id: observer?.retentionRequestId }]);
        return { status: 'no_evidence' };
      });
      const services = { ...app, sendRagMessage: send };
      let store: ConversationSessions | undefined;
      function Dashboard({ shown }: { shown: boolean }) {
        store = useConversationSessions();
        return shown ? (
          <OverviewOwnedArtifacts
            services={services}
            prepare={undefined}
            onOpenSource={noAction}
            isCurrent={trueOwner}
            retainedPresentation={trueOwner}
            ownership={route}
          >
            <Widgets />
          </OverviewOwnedArtifacts>
        ) : null;
      }
      const options = app.conversationSessionOptions();
      const scene = (shown: boolean) => (
        <ConversationSessionsProvider options={options}>
          <Dashboard shown={shown} />
        </ConversationSessionsProvider>
      );
      view = await render(scene(false));
      await act(async () => {
        await store?.synchronizeModel();
      });
      expect(store?.getSnapshot().sessions[0]?.modelSelectionFailed).toBe(true);
      expect(http.requests).toEqual([]);
      expect(authorize).not.toHaveBeenCalled();
      await view.rerender(scene(true));
      if (!button) {
        await waitFor(() => expect(http.requests).toHaveLength(1));
        await view.rerender(scene(false));
        await act(async () => gate.resolve());
        expect(
          store?.savedReportLease(store.getSnapshot().activeId),
        ).toBeNull();
        await expect(
          resolveSelectedAiProvider(undefined, undefined, {
            kind: 'report-membership',
          }),
        ).resolves.toMatchObject({ status: 'unavailable' });
        expect(send).not.toHaveBeenCalled();
        expect(authorize).not.toHaveBeenCalled();
        return;
      }
      await waitFor(() => expect(screen.getByTestId(button)).toBeEnabled());
      expect(
        store?.savedReportLease(store.getSnapshot().activeId),
      ).toBeTruthy();
      await expect(
        resolveSelectedAiProvider(undefined, undefined, 'conversation-text'),
      ).resolves.toEqual({ status: 'unavailable' });
      // The saved choice alone cannot hold this selection for a warm send.
      expect(
        captureNativeConversationSelectionWitness()?.(choice.providerId),
      ).toBeNull();
      await fireEvent.press(screen.getByTestId(button));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(send.mock.calls[0]?.[4]?.intent).toBe(kind);
      expect(http.requests.map(w => [w.method, w.url, w.body])).toEqual([
        ['GET', 'https://api.anthropic.com/v1/models/' + modelId, undefined],
      ]);
      expect(authorize).not.toHaveBeenCalled();
    } finally {
      await view?.unmount();
      await providerSelectionStore.clear();
      jest.mocked(conversationExecutionNative).mockReset();
      restore();
      mockDb = undefined;
      f.close();
      AppState.currentState = priorPhase;
    }
  },
);
