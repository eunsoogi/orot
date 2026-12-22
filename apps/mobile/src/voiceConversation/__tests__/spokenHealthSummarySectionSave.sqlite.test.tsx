import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import { act, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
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
  submitHealthSummaryMemoryMessage,
} from '../../memory/testSupport/healthSummarySectionRequests';
import { healthSummarySectionSelectedModel } from '../../memory/testSupport/healthSummarySectionSelectedModel';
import { mountHealthSummaryConversation } from '../../memory/testSupport/mountHealthSummaryConversation';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { activeSessionExecution } from '../../ragConversation/testSupport/continuousSessionFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { conversationVoiceDependencies } from '../conversationVoiceDependencies';

type Entry = 'typed' | 'spoken';
type Where = 'on-device' | 'cloud';
type Integration = ReturnType<typeof createConversationSummaryIntegration>;
type SelectedAi = ReturnType<
  typeof healthSummarySectionSelectedModel
>['selectedAi'];
const fixture = healthSummarySectionCases[0];
const saved = t('savedMemory.generatedReportHealthSummarySectionSaved');

/** The app's own voice turn over the mounted conversation. */
async function speak(
  store: ConversationSessions,
  selectedAi: SelectedAi,
  onSend: Integration['sendRagMessage'],
) {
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
        onSend,
      },
    },
    selected: { current: { value, revision: 0, sessionId } },
    owned: { current: null },
  });
  const providerId = value.provider.id;
  const turn = { sessionId, providerId, turnId: 'spoken' };
  const { signal } = new AbortController();
  expect(await voice.authorize(turn, signal)).toBe(true);
  return voice.submit(turn, fixture.question, signal).catch(() => undefined);
}

/** One request for a part of the saved summary, through the mounted app. */
async function requestSection(
  where: Where,
  entry: Entry,
  options: { decline?: true; covers?: 'records-only' } = {},
) {
  const f = await setup();
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  const restore = installReceiptFixturePlatform(() => {});
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest
    .mocked(conversationExecutionNative)
    .mockReturnValue(activeSessionExecution());
  let view:
    Awaited<ReturnType<typeof mountHealthSummaryConversation>> | undefined;
  try {
    const generate = healthSummarySectionModel(
      fixture,
      () => {},
      Promise.resolve(),
    );
    const capabilities = { ...apple.provider.capabilities, toolCalling: true };
    const { model, selectedAi, consent } = healthSummarySectionSelectedModel(
      { ...apple, provider: { ...apple.provider, generate, capabilities } },
      where,
      options.covers,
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
      consent,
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
    const send = jest.fn(integration.sendRagMessage);
    view = await mountHealthSummaryConversation(
      integration.conversationSessionOptions(),
      send,
    );
    const { store } = view;
    let heard: Promise<string | undefined> | undefined;
    if (entry === 'typed')
      await submitHealthSummaryMemoryMessage(fixture.question);
    else
      await act(async () => {
        heard = speak(store, selectedAi, send);
      });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const asks = entry === 'spoken' && !options.covers;
    if (asks) {
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      // The exact stored part is on screen and nothing is kept yet.
      expect(alert.mock.calls[0]![1]).toBe(
        `${section.title}\n\n${section.summary}`,
      );
      expect(await storage.listSavedGeneratedReportReferences()).toEqual([]);
      await pressAlertButton(alert, options.decline ? 0 : 1);
    }
    let spoken: string | undefined;
    await act(async () => {
      await send.mock.results[0]!.value;
      spoken = await heard;
    });
    return {
      outcome: await send.mock.results[0]!.value,
      spoken,
      questions: alert.mock.calls.length,
      steps: generate.mock.calls.map(([{ messages, tools, toolChoice }]) => ({
        messages,
        tools,
        toolChoice,
      })),
      kept: (await storage.listSavedGeneratedReportReferences()).map(
        ({ reportKind }) => reportKind,
      ),
    };
  } finally {
    await view?.unmount();
    restore();
    alert.mockRestore();
    AppState.currentState = previousState;
    f.close();
  }
}

test('one part of a saved summary takes the same steps typed or spoken, on every model', async () => {
  const typed = await requestSection('on-device', 'typed');
  expect(typed.steps.map(({ tools }) => tools?.[0]?.name)).toEqual([
    'classify-memory-request',
    'remember-health-summary-section',
  ]);
  expect(typed).toMatchObject({
    outcome: { status: 'answer', answer: saved },
    questions: 0,
    kept: ['health_summary_section'],
  });
  expect(await requestSection('cloud', 'typed')).toEqual(typed);
  // Speaking adds only the confirmation and the spoken reply.
  const spoken = { ...typed, questions: 1, spoken: saved };
  expect(await requestSection('on-device', 'spoken')).toEqual(spoken);
  expect(await requestSection('cloud', 'spoken')).toEqual(spoken);
});

test.each(['on-device', 'cloud'] as const)(
  'a declined spoken part keeps nothing and claims nothing: %s',
  async where => {
    const declined = await requestSection(where, 'spoken', { decline: true });
    expect(declined).toMatchObject({
      outcome: { status: 'failure', kind: 'health_summary_section_unverified' },
      questions: 1,
      kept: [],
    });
    expect(declined.spoken).toBeUndefined();
  },
);

test.each(['typed', 'spoken'] as const)(
  'a cloud model without permission for saved AI results receives nothing: %s',
  async entry => {
    const refused = await requestSection('cloud', entry, {
      covers: 'records-only',
    });
    expect(refused).toMatchObject({
      outcome: { status: 'failure', kind: 'consent_required' },
      questions: 0,
      steps: [],
      kept: [],
    });
    expect(refused.spoken).toBeUndefined();
  },
);
