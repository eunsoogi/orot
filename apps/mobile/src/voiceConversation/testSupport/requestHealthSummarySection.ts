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
import {
  beforeSectionPermission,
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
export const fixture = healthSummarySectionCases[0];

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
export async function requestSection(
  where: Where,
  entry: Entry,
  options: {
    decline?: true;
    covers?: 'records-only';
    withdrawn?: true;
  } = {},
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
    if (options.withdrawn)
      beforeSectionPermission(
        consent.authorize,
        section.summary,
        consent.withdraw,
      );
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
    const asks = entry === 'spoken' && !options.covers && !options.withdrawn;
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
      // Everything the model receives, except the local cancellation signal.
      steps: generate.mock.calls.map(([{ signal: _signal, ...sent }]) => sent),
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
