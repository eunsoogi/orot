import { act, render, waitFor } from '@testing-library/react-native';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { Alert, AppState } from 'react-native';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { rememberingModel } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { conversationVoiceDependencies } from '../../voiceConversation/conversationVoiceDependencies';
import { ConversationScreen } from '../ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import type { ConversationSessions } from '../conversationSessionTypes';
import { selectedModelOption } from './apiKeyModelSend';
import { activeSessionExecution, setup } from './continuousSessionFixture';
import { submitPossibilityFixture as submit } from './semanticPossibilityBookmarkFixture';

/** The device database runs one transaction at a time; the test one does not. */
function serializeTransactions(database: SqlDatabase) {
  const execute = database.transaction.bind(database);
  let idle = Promise.resolve();
  database.transaction = work => {
    const pending = idle.then(() => execute(work));
    idle = pending.then(
      () => {},
      () => {},
    );
    return pending;
  };
}

/** One remember request through the app's own screen or voice turn, model
 * choice, session, confirmation and store. Only the model is synthetic. */
export async function rememberInApp(
  providerId: string,
  input: {
    readonly words: string;
    readonly statement?: string;
    readonly spoken: boolean;
    readonly decline?: true;
  },
) {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const selection = { providerId, modelId: apple.modelId };
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const option = selectedModelOption(providerId, () => true);
  const f = await setup(selection);
  serializeTransactions(f.database);
  const { sendRagMessage, steps, offered } = rememberingModel({
    providerId,
    statement: input.statement,
    database: f.database,
    storage: f.storage,
  });
  const selected = {
    status: 'ready' as const,
    selection,
    option,
    provider: option.provider,
    modelId: option.modelId,
    recipient: 'Synthetic model',
    remoteProcessing: providerId !== apple.provider.id,
  };
  let store!: ConversationSessions;
  function OwnStore() {
    store = useConversationSessions();
    return null;
  }
  const view = await render(
    <ConversationSessionsProvider
      options={{
        ...f.options,
        ...continuousSessionOption(
          async () => selected,
          async () => f.storage,
          captureNativeConversationSelectionWitness,
        ),
        execution: activeSessionExecution(),
      }}
    >
      <OwnStore />
      <ConversationScreen
        onSend={sendRagMessage}
        onBack={() => {}}
        onOpenSource={() => {}}
      />
    </ConversationSessionsProvider>,
  );
  const say = async () => {
    const sessionId = store.getSnapshot().activeId;
    const voice = conversationVoiceDependencies({
      native: {} as never,
      latest: {
        current: {
          store,
          sessionId,
          busy: false,
          photoPending: false,
          selectionRevision: 0,
          resolveSelectedAi: async () => selected,
          onSend: sendRagMessage,
        },
      },
      selected: { current: { value: selected, revision: 0, sessionId } },
      owned: { current: null },
    });
    const turn = { sessionId, providerId, turnId: 'spoken-turn' };
    const { signal } = new AbortController();
    expect(await voice.authorize(turn, signal)).toBe(true);
    return voice.submit(turn, input.words, signal);
  };
  try {
    let answer: Promise<string | undefined> | undefined;
    if (input.spoken)
      await act(async () => {
        answer = say().catch(() => undefined);
      });
    else await submit(input.words);
    const session = () => {
      const { activeId, sessions } = store.getSnapshot();
      return sessions.find(item => item.id === activeId)!;
    };
    const settled = () =>
      !session().busy &&
      (session().messages.length > 1 || Boolean(session().error));
    await waitFor(() =>
      expect(alert.mock.calls.length > 0 || settled()).toBe(true),
    );
    const asked = alert.mock.calls.map(([, message]) => message);
    if (asked.length) await pressAlertButton(alert, input.decline ? 0 : 1);
    await waitFor(() => expect(settled()).toBe(true));
    const notes = createManualHistoryRepository(f.database);
    return {
      steps,
      offered: offered[0] ?? [],
      asked,
      saved: (await notes.list()).map(note => note.details),
      shown: session().messages.at(-1)?.content,
      answer: await answer,
    };
  } finally {
    await view.unmount();
    AppState.currentState = phase;
    jest.restoreAllMocks();
    f.store.dispose();
    f.close();
  }
}
