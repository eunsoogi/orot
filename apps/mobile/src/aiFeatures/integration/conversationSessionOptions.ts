import { conversationJoinedHistoryOption } from './conversationJoinedHistoryOption';
import { conversationHistoryPageOption } from './conversationHistoryPageOption';
import { conversationSavedHistoryDisplayOption } from './conversationSavedHistoryDisplayOption';
import { restoreConversationSessionTurns } from './restoreConversationSessionTurns';
import type { ConversationSessionOptionInput } from './conversationSessionOptionInput';
import { continuousSessionOption } from './continuousSessionOption';
import { restoreConversationSteering } from './restoreConversationSteering';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import type { ConversationSessionOptions } from '../../ragConversation/conversationSessionTypes';
import { createConversationDurableIdentity } from '../../ragConversation/conversationDurableIdentity';
import { captureConversationToolSources } from './captureConversationToolSources';
import { conversationStoredToolObserver } from './conversationStoredToolObserver';
import { releaseLiveConversation } from '../../providers/liveConversation';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { createTreatmentSourceResolver } from './resolveTreatmentSource';
import { restoreConversationTaskCards } from './restoreConversationTaskCards';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessionStorage } from './conversationSessionStorage';
import { createConversationMediaToolSource } from './conversationMediaToolSource';
import { createConversationStoredPhotos } from '../../ragConversation/conversationStoredPhotos';
import { conversationPhotoPreparationOption } from './conversationPhotoPreparation';
import { discardConfirmedConversationPhoto } from '../../medicalDocuments/discardConfirmedConversationPhoto';
import { createConversationConfirmedPhotoCleanup } from '../../ragConversation/conversationConfirmedPhotoCleanup';

// Another model answers next, so the last one keeps nothing of the conversation.
providerSelectionStore.subscribeChanges(releaseLiveConversation);

/** Bind the app-owned session store to encrypted writes and source-checked restoration. */
export function createConversationSessionOptions(
  input: ConversationSessionOptionInput,
): ConversationSessionOptions {
  const photo = conversationPhotoPreparationOption(input);
  const openStorage = createConversationSessionStorage(input.loadLocalData);
  const storedPhotos = createConversationStoredPhotos(openStorage);
  const retryConfirmedPhotoCleanup = createConversationConfirmedPhotoCleanup(
    openStorage,
    discardConfirmedConversationPhoto,
  );
  const continuous = continuousSessionOption(
    input.selectText ?? input.selectedAi,
    openStorage,
    input.captureSelectionWitness,
    input.selectRetainedSession,
  );
  return {
    ...photo,
    retryConfirmedPhotoCleanup,
    ordinaryMemory: input.ordinaryMemory,
    useProtectedPromptHistory: true,
    releaseLiveContext: releaseLiveConversation,
    writeDirectPhotoReply: async (...args) =>
      (await openStorage()).writeDirectPhotoReply(...args),
    storeDirectPhoto: storedPhotos.store,
    // Photo and file turns get the typed turn's tools from the same
    // registry, so a cited record opens like any other conversation source.
    ...(input.consent && {
      mediaTools: createConversationMediaToolSource({
        loadLocalData: input.loadLocalData,
        registry: input.registry,
        consent: input.consent,
      }),
    }),
    readJoinedHistory: conversationJoinedHistoryOption(openStorage),
    readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(openStorage),
    readPlainContextPage: async (...args) =>
      (await openStorage()).readPlainContextPage(...args),
    restoreSessionPage: conversationHistoryPageOption(input, openStorage),
    ...continuous,
    restoreSteering: restoreConversationSteering(openStorage),
    coldResume: input.coldResume && {
      ...input.coldResume,
      selectionUnchanged: continuous.selectionUnchanged,
    },
    execution: conversationExecutionNative() ?? undefined,
    listSessions: async cursor => (await openStorage()).listSessions(cursor),
    readSessionTitles: async sessions =>
      (await openStorage()).readSessionTitles(sessions),
    restoreTasks: async (sessionId, signal) => {
      const storage = await openStorage();
      return restoreConversationTaskCards(storage, sessionId, signal);
    },
    resolveTreatmentSource: createTreatmentSourceResolver(input),
    retention: createConversationSessionRetention({
      openStorage,
      createId: createConversationDurableIdentity,
      now: () => new Date().toISOString(),
      retryConfirmedPhotoCleanup,
      reconcileStoredPhotos: storedPhotos.reconcile,
      captureToolSources: async (event, sessionId) =>
        captureConversationToolSources(
          event,
          input.registry,
          await openStorage(),
          sessionId,
        ),
      onToolEventStored: conversationStoredToolObserver(
        openStorage,
        input.loadLocalData,
        input.registry,
      ),
    }),
    restoreSession: (sessionId, signal) =>
      restoreConversationSessionTurns(input, openStorage, sessionId, signal),
  };
}
