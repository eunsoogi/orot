import { act, render, waitFor } from '@testing-library/react-native';
import { createManualHistoryRepository } from '@orot/storage';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { rememberingModel } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { applyChangesIn } from '../../memory/conversationMemoryPort';
import { createConversationMemorySwitch } from '../../storage/conversationMemorySwitch';
import { serializeTransactions } from '../../storage/testSupport/serializeTransactions';
import { conversationVoiceDependencies } from '../../voiceConversation/conversationVoiceDependencies';
import { OpenChangedItemContext } from '../ConversationChangeRows';
import { ConversationScreen } from '../ConversationScreen';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import type { ConversationExecutionAdapter } from '../conversationExecutionLease';
import type {
  ConversationSessionOptions,
  ConversationSessions,
} from '../conversationSessionTypes';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { selectedModelOption } from './apiKeyModelSend';
import { setup } from './continuousSessionFixture';

type Display = ReturnType<typeof captureDisplayTransitions>;
type Fixture = Awaited<ReturnType<typeof setup>>;

/** The app's own Conversation screen, voice turns, model choice, session and
 * store over a test database. Only the model and iOS are synthetic. */
export async function conversationInApp(
  providerId: string,
  input: {
    readonly model: Omit<
      Parameters<typeof rememberingModel>[0],
      'providerId' | 'storage'
    >;
    /** The switch that keeps memories without being asked. */
    readonly automatic: boolean;
    /** Optional actual file backing for a cold-database reopen. */
    readonly databasePath?: string;
    readonly execution: (display: Display) => ConversationExecutionAdapter;
    /** Runs around the changes of each stored answer. */
    readonly onSave?: (save: () => Promise<void>) => Promise<void>;
    readonly sender?: (
      send: ConversationScreenProps['onSend'],
    ) => ConversationScreenProps['onSend'];
    readonly options?: (f: Fixture) => Partial<ConversationSessionOptions>;
    readonly retention?: (
      f: Fixture,
    ) => Partial<Parameters<typeof createConversationSessionRetention>[0]>;
    /** Opens the memory or record of a status line. */
    readonly onOpenChangedItem?: jest.Mock;
    /** A system call that keeps a spoken turn alive in the background. */
    readonly systemCall?: true;
  },
) {
  const app = captureDisplayTransitions();
  const execution = input.execution(app);
  const selection = { providerId, modelId: apple.modelId };
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
  let credentialCurrent = true;
  const option = selectedModelOption(providerId, () => credentialCurrent);
  const f = await setup(selection, input.databasePath);
  serializeTransactions(f.database);
  const model = rememberingModel({
    ...input.model,
    providerId,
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
  /** Every check of the saved model, such as the one after a return. */
  const modelCheck = jest.fn(async () => selected);
  const memorySwitch = createConversationMemorySwitch(f.database);
  if (!input.automatic) await memorySwitch.revoke();
  const settlements: Promise<boolean>[] = [];
  const apply = applyChangesIn(async () => f.database);
  let turn = 0;
  const onSend = input.sender?.(model.sendRagMessage) ?? model.sendRagMessage;
  let store!: ConversationSessions;
  function Scene({ covered }: { readonly covered: boolean }) {
    store = useConversationSessions();
    const visible = useConversationVisibility(
      () => !covered,
      false,
      false,
      true,
    );
    return (
      <OpenChangedItemContext.Provider value={input.onOpenChangedItem}>
        <ConversationScreen
          isEntryCurrent={visible}
          onSend={onSend}
          onBack={() => {}}
          onOpenSource={() => {}}
        />
      </OpenChangedItemContext.Provider>
    );
  }
  const options: ConversationSessionOptions = {
    ...f.options,
    ...continuousSessionOption(
      modelCheck,
      async () => f.storage,
      captureNativeConversationSelectionWitness,
    ),
    execution,
    retention: createConversationSessionRetention({
      openStorage: async () => f.storage,
      createId: () => `synthetic-turn-${++turn}`,
      // Each request gets a later time, as in the app.
      now: () => new Date(Date.UTC(2026, 10, 16, 0, 0, ++turn)).toISOString(),
      onAnswerStored(...stored) {
        const save = () => apply(...stored);
        const pending = input.onSave ? input.onSave(save) : save();
        settlements.push(
          pending.then(
            () => true,
            () => false,
          ),
        );
        return pending;
      },
      ...input.retention?.(f),
    }),
    ...input.options?.(f),
  };
  const tree = (covered = false) => (
    <ConversationSessionsProvider options={options}>
      <Scene covered={covered} />
    </ConversationSessionsProvider>
  );
  const view = await render(tree());
  let turns = 0;
  const owned = { current: null };
  let speech = new AbortController();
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
          onSend,
        },
      },
      selected: { current: { value: selected, revision: 0, sessionId } },
      owned,
      isSystemCallActive: () => input.systemCall === true,
    });
    const turnId = `spoken-turn-${++turns}`;
    const said = { sessionId, providerId, turnId };
    speech = new AbortController();
    const { signal } = speech;
    expect(await voice.authorize(said, signal)).toBe(true);
    signal.addEventListener('abort', () => voice.cancel(said), { once: true });
    return voice.submit(said, words, signal);
  };
  const session = () => {
    const { activeId, sessions } = store.getSnapshot();
    return sessions.find(item => item.id === activeId)!;
  };
  return {
    ...f,
    app,
    model,
    modelCheck,
    say,
    endSpeech: () => speech.abort(),
    session,
    settlements,
    conversations: () => store,
    /** The person changes the switch that keeps memories. */
    setAutomatic: (on: boolean) =>
      on ? memorySwitch.enable() : memorySwitch.revoke(),
    /** The person signs in with another key, or chooses another model. */
    replaceAccount: () => {
      credentialCurrent = false;
    },
    replaceModel: () =>
      providerSelectionStore.save({ providerId, modelId: 'synthetic-other' }),
    /** Another conversation is opened, and then the first one again. */
    async openAnotherAndReturn() {
      const first = store.getSnapshot().activeId;
      const other = 'synthetic-other-conversation';
      await f.storage.createSession(other, await f.storage.currentGeneration());
      await store.attachExisting(other, 0, '2026-11-17T00:00:00.000Z');
      expect(store.getSnapshot().activeId).not.toBe(first);
      store.select(first);
    },
    /** Another screen covers this one, or uncovers it again. */
    cover: (covered: boolean) => view.rerender(tree(covered)),
    ready: () => waitFor(() => expect(session().restoring).toBeFalsy()),
    savedNotes: async () =>
      (await createManualHistoryRepository(f.database).list()).map(
        note => note.details,
      ),
    async close() {
      await act(async () => {});
      await view.unmount();
      app.restore();
      jest.restoreAllMocks();
      f.store.dispose();
      f.close();
    },
  };
}
