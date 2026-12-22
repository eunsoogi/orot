import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { createConversationSummaryIntegration } from '../../aiFeatures/integration/conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { installReceiptFixturePlatform } from '../../aiFeatures/integration/testSupport/conversationReceiptFixturePlatform';
import {
  apple,
  localData,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { t } from '../../i18n';
import {
  healthSummarySectionCases,
  healthSummarySectionModel,
  seedHealthSummarySections,
} from '../../memory/testSupport/healthSummarySectionRequests';
import { healthSummarySectionSelectedModel } from '../../memory/testSupport/healthSummarySectionSelectedModel';
import { ConversationScreen } from '../../ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../ragConversation/ConversationSessionsContext';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { activeSessionExecution } from '../../ragConversation/testSupport/continuousSessionFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { conversationVoiceDependencies } from '../conversationVoiceDependencies';

const fixture = healthSummarySectionCases[0];

test.each([
  ['approved', 1],
  ['declined', 0],
])('a section asked for by voice is shown, then %s', async (_, button) => {
  const f = await setup();
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  const restore = installReceiptFixturePlatform(() => {});
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const execution = activeSessionExecution();
  jest.mocked(conversationExecutionNative).mockReturnValue(execution);
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    const generate = healthSummarySectionModel(
      fixture,
      () => {},
      Promise.resolve(),
    );
    const { model, selectedAi } = healthSummarySectionSelectedModel(
      {
        ...apple,
        provider: {
          ...apple.provider,
          generate,
          capabilities: { ...apple.provider.capabilities, toolCalling: true },
        },
      },
      fixture.mode,
    );
    const storage = createConversationArtifactStorage(
      f.db,
      handle => handle === f.db,
    );
    const session = await storage.continuousSession(
      model,
      'fixture-active',
      date,
      new AbortController().signal,
    );
    const { section } = await seedHealthSummarySections(f, session.id);
    const integration = createConversationSummaryIntegration({
      consent: { authorize: async () => 'authorized' },
      dependencies: {},
      selectedAi,
      registry: new LocalEvidenceReferenceRegistry(),
      loadData: async () => ({
        ...localData([]).data,
        openConversationArtifactStorage: async () => storage,
      }),
      sendRagMessage: jest.fn(),
      loadSavedVisitQuestions: jest.fn(),
    });
    let store!: ConversationSessions;
    function OwnStore() {
      store = useConversationSessions();
      return null;
    }
    view = await render(
      <ConversationSessionsProvider
        options={integration.conversationSessionOptions()}
      >
        <OwnStore />
        <ConversationScreen
          onSend={integration.sendRagMessage}
          onBack={() => {}}
          onOpenSource={() => {}}
        />
      </ConversationSessionsProvider>,
    );
    await screen.findByTestId('health-summary-card');
    const sessionId = store.getSnapshot().activeId;
    const value = await selectedAi();
    if (value.status !== 'ready') throw new Error('No synthetic model');
    const voice = conversationVoiceDependencies({
      native: {} as never,
      latest: {
        current: {
          store,
          sessionId,
          busy: false,
          photoPending: false,
          selectionRevision: 0,
          resolveSelectedAi: async () => value,
          onSend: integration.sendRagMessage,
        },
      },
      selected: { current: { value, revision: 0, sessionId } },
      owned: { current: null },
    });
    const turn = { sessionId, providerId: model.providerId, turnId: 'spoken' };
    const { signal } = new AbortController();
    expect(await voice.authorize(turn, signal)).toBe(true);
    let answer: Promise<string | undefined> | undefined;
    await act(async () => {
      answer = voice
        .submit(turn, fixture.question, signal)
        .catch(() => undefined);
    });
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0]![1]).toBe(
      `${section.title}\n\n${section.summary}`,
    );
    expect(await storage.listSavedGeneratedReportReferences()).toEqual([]);
    await pressAlertButton(alert, button);
    let heard: string | undefined;
    await act(async () => {
      heard = await answer;
    });
    expect(heard).toBe(
      button
        ? t('savedMemory.generatedReportHealthSummarySectionSaved')
        : undefined,
    );
    expect(await storage.listSavedGeneratedReportReferences()).toHaveLength(
      button,
    );
  } finally {
    await view?.unmount();
    restore();
    alert.mockRestore();
    AppState.currentState = previousState;
    f.close();
  }
});
