import { act, render, waitFor } from '@testing-library/react-native';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { Alert } from 'react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  rememberingModel,
  type SaveCall,
} from '../../aiFeatures/integration/testSupport/rememberingModel';
import { saveOrdinaryConversationMemoryNote } from '../../storage/ordinaryConversationMemoryNote';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { conversationVoiceDependencies } from '../../voiceConversation/conversationVoiceDependencies';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { ConversationScreen } from '../ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import type { ConversationSessions } from '../conversationSessionTypes';
import type { OrdinaryConversationMemoryPort } from '../ordinaryConversationMemoryTask';
import { selectedModelOption } from './apiKeyModelSend';
import { activeSessionExecution, setup } from './continuousSessionFixture';
import { ordinaryMemoryEnrollmentFixture } from './ordinaryMemoryPlanFixture';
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

type OrdinarySave = Parameters<OrdinaryConversationMemoryPort['save']>;
export type Interruption = 'background' | 'voice ended' | 'newer utterance';

/** Remember requests through the app's own screen or voice turns, model
 * choice, session, confirmation and store. Only the model is synthetic. */
export async function rememberInApp(
  providerId: string,
  input: {
    readonly words: string;
    readonly statement?: string;
    readonly call?: SaveCall;
    /** Said or typed first, so the conversation holds a stored answer. */
    readonly before?: readonly string[];
    readonly spoken: boolean;
    readonly decline?: true;
    /** The setting that keeps reply preferences without asking. */
    readonly automatic?: true;
    /** The app goes to the background while the model answers. */
    readonly leaves?: true;
    /** Makes the same request a second time and reports that one. */
    readonly again?: true;
    /** Happens while the confirmation is on screen, before it is accepted. */
    readonly meanwhile?: Interruption;
  },
) {
  const app = captureDisplayTransitions();
  jest
    .mocked(conversationExecutionNative)
    .mockReturnValue(activeSessionExecution());
  const selection = { providerId, modelId: apple.modelId };
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const option = selectedModelOption(providerId, () => true);
  const f = await setup(selection);
  serializeTransactions(f.database);
  const { sendRagMessage, steps, offered, renewCall } = rememberingModel({
    providerId,
    statement: input.statement,
    call: input.call,
    holdCall: true,
    onAsk: () => {
      if (input.leaves) app.move('background');
    },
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
  const automatic = await ordinaryMemoryEnrollmentFixture(
    f.database,
    input.automatic ? 'enrolled' : 'opted out',
  );
  const settlements: Promise<boolean>[] = [];
  const ordinaryMemory = {
    capture: automatic.capture,
    save(...[captured, source, current]: OrdinarySave) {
      const pending = saveOrdinaryConversationMemoryNote(
        captured,
        source,
        true,
        current,
      );
      settlements.push(pending);
      return pending;
    },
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
        ordinaryMemory,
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
  let speech = new AbortController();
  let turns = 0;
  const owned = { current: null };
  const say = async (words: string) => {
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
      owned,
    });
    const turnId = `spoken-turn-${++turns}`;
    const turn = { sessionId, providerId, turnId };
    speech = new AbortController();
    const { signal } = speech;
    expect(await voice.authorize(turn, signal)).toBe(true);
    signal.addEventListener('abort', () => voice.cancel(turn), { once: true });
    return voice.submit(turn, words, signal);
  };
  const session = () => {
    const { activeId, sessions } = store.getSnapshot();
    return sessions.find(item => item.id === activeId)!;
  };
  /** Sends one message and waits for its answer or its confirmation. */
  const send = async (words: string) => {
    const shown = session()?.messages.length ?? 0;
    let answer: Promise<string | undefined> | undefined;
    if (input.spoken)
      await act(async () => {
        answer = say(words).catch(() => undefined);
      });
    else await submit(words);
    const settled = () =>
      !session().busy &&
      (session().messages.length > shown + 1 || Boolean(session().error));
    await waitFor(() =>
      expect(alert.mock.calls.length > 0 || settled()).toBe(true),
    );
    return { answer: () => answer, settled };
  };
  const interrupt = {
    background: async () => app.move('background'),
    'voice ended': async () => speech.abort(),
    async 'newer utterance'() {
      speech.abort();
      await waitFor(() => expect(session().busy).toBe(false));
      await say('다른 이야기를 할게요.').catch(() => undefined);
    },
  } satisfies Record<Interruption, () => Promise<unknown>>;
  try {
    for (const words of input.before ?? []) {
      const { answer } = await send(words);
      await act(async () => {
        await answer();
      });
    }
    const heard = session()?.messages.at(-1)?.content;
    const request = async () => {
      alert.mockClear();
      renewCall();
      const { answer, settled } = await send(input.words);
      const asked = alert.mock.calls.map(([, message]) => message);
      if (asked.length) {
        if (input.meanwhile) await act(interrupt[input.meanwhile]);
        await pressAlertButton(alert, input.decline ? 0 : 1);
      }
      await waitFor(() => expect(settled()).toBe(true));
      return { asked, answer: await answer() };
    };
    let result = await request();
    if (input.again) result = await request();
    await act(async () => {
      await Promise.all(settlements);
    });
    const notes = createManualHistoryRepository(f.database);
    return {
      steps,
      offered,
      ...result,
      /** The answer that `before` ended with, as the conversation shows it. */
      heard,
      saved: (await notes.list()).map(note => note.details),
      savedAnswers: await f.storage.listSavedConversationAnswers(),
      shown: session().messages.at(-1)?.content,
    };
  } finally {
    await view.unmount();
    app.restore();
    jest.restoreAllMocks();
    f.store.dispose();
    f.close();
  }
}
