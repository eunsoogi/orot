import { act, render, waitFor } from '@testing-library/react-native';
import { createManualHistoryRepository } from '@orot/storage';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { rememberingModel } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { saveOrdinaryConversationMemoryNote } from '../../storage/ordinaryConversationMemoryNote';
import { serializeTransactions } from '../../storage/testSupport/serializeTransactions';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { conversationVoiceDependencies } from '../../voiceConversation/conversationVoiceDependencies';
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
import type { OrdinaryConversationMemoryPort } from '../ordinaryConversationMemoryTask';
import { selectedModelOption } from './apiKeyModelSend';
import { setup } from './continuousSessionFixture';
import { ordinaryMemoryEnrollmentFixture } from './ordinaryMemoryPlanFixture';

type Display = ReturnType<typeof captureDisplayTransitions>;
type Fixture = Awaited<ReturnType<typeof setup>>;

/** The app's own Conversation screen, voice turns, model choice, session and
 * store over a test database. Only the model and iOS are synthetic. */
export async function conversationInApp(
  providerId: string,
  input: {
    readonly model: Omit<
      Parameters<typeof rememberingModel>[0],
      'providerId' | 'database' | 'storage'
    >;
    /** The setting that keeps reply preferences without asking. */
    readonly automatic: boolean;
    /** Optional actual file backing for a cold-database reopen. */
    readonly databasePath?: string;
    /** The setting that keeps routines without asking. */
    readonly routines?: true;
    readonly execution: (display: Display) => ConversationExecutionAdapter;
    /** Runs around each automatic save. */
    readonly onSave?: (save: () => Promise<boolean>) => Promise<boolean>;
    readonly sender?: (
      send: ConversationScreenProps['onSend'],
    ) => ConversationScreenProps['onSend'];
    readonly options?: (f: Fixture) => Partial<ConversationSessionOptions>;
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
  /** Every check of the saved model, such as the one after a return. */
  const modelCheck = jest.fn(async () => selected);
  const enrollment = await ordinaryMemoryEnrollmentFixture(
    f.database,
    input.automatic ? 'enrolled' : 'opted out',
    input.routines,
  );
  const settlements: Promise<boolean>[] = [];
  const ordinaryMemory: OrdinaryConversationMemoryPort = {
    capture: enrollment.capture,
    save(captured, source, current) {
      const save = () =>
        saveOrdinaryConversationMemoryNote(captured, source, true, current);
      const pending = input.onSave ? input.onSave(save) : save();
      settlements.push(pending.catch(() => false));
      return pending;
    },
  };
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
      <ConversationScreen
        isEntryCurrent={visible}
        onSend={onSend}
        onBack={() => {}}
        onOpenSource={() => {}}
      />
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
    ordinaryMemory,
    ...input.options?.(f),
  };
  const tree = (covered = false) => (
    // Reduce Motion settles AiResponseText's decorative fade-in immediately in host tests.
    <NavigationMotionContext.Provider value>
      <ConversationSessionsProvider options={options}>
        <Scene covered={covered} />
      </ConversationSessionsProvider>
    </NavigationMotionContext.Provider>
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
    /** The person changes the setting that keeps memories without asking. */
    async setAutomatic(on: boolean) {
      const { enrollment: setting } = enrollment;
      const epoch = on ? 'b'.repeat(64) : null;
      await setting.replace(await setting.read(), epoch, () => true);
    },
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
