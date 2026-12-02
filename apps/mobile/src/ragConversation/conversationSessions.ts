import { conversationSessionErrorState } from './conversationSessionErrorState';
import { invalidateTasks } from './invalidateConversationTaskRefresh';
import { conversationPhotoSurface } from './conversationPhotoSurface';
import { prepareConversationSend } from './conversationSendPreflight';
import { continuousConversationPolicy } from './continuousConversationPolicy';
import { conversationRecoveryActions } from './conversationRecoveryActions';
import { createConversationSessionRequests } from './conversationSessionRequests';
import { conversationDispatch } from './conversationDispatch';
import type * as S from './conversationSessionTypes';
import { conversationRestorationForOptions } from './conversationSessionRestoreState';
import { createConversationSessionAttachment } from './conversationSessionAttachment';
import { createConversationRetrySave } from './conversationRetrySave';
import { refreshConversationSources } from './conversationSourceRefresh';
import { createConversationListeners } from './conversationListeners';
import { createConversationVisitReviewUpdater } from './conversationVisitReviewUpdate';
import {
  createConversationSessionSeed,
  initialConversationSnapshot,
} from './conversationEmptySession';
import { createConversationNavigation } from './conversationSessionTransitions';
import { conversationTreatmentOwnership } from './conversationTreatmentOwnership';
import { createConversationHistoryLoader } from './conversationHistoryLoader';
import { createConversationSessionRemoval } from './conversationSessionRemoval';
import { createConversationTasks } from './createConversationTasks';
export type ConversationSender = S.ConversationSender;
export type ConversationSession = S.ConversationSession;
export type ConversationSessions = S.ConversationSessions;
export function createConversationSessions(
  options: S.ConversationSessionOptions = {},
) {
  const { owner, empty } = createConversationSessionSeed();
  let bindSender: S.BindConversationSender = sender => sender;
  let beforeSend: Parameters<typeof conversationDispatch>[0]['beforeSend'];
  let snapshot = initialConversationSnapshot(empty());
  const listeners = createConversationListeners();
  let disposed = false;
  const epoch = { lifecycle: 0, selection: 0 };
  const activePhotoId = () => !disposed && snapshot.activeId;
  const photoSurface = conversationPhotoSurface(options, activePhotoId);
  const apply = (next: S.ConversationSnapshot | null) => {
    if (!next) return;
    if (next.activeId !== snapshot.activeId) epoch.selection++;
    snapshot = next;
    photoSurface.directPhotoDrafts.revalidate();
    listeners.emit();
  };
  const update = (
    id: number,
    change: Partial<S.ConversationSession>,
    stream = false,
  ) => {
    if (disposed) return;
    snapshot = conversationSessionErrorState.update(snapshot, id, change);
    if (stream) listeners.emitStream();
    else listeners.emit();
  };
  const find = (id: number) => snapshot.sessions.find(item => item.id === id)!;
  const { taskState, taskRefresh } = createConversationTasks({
    options,
    find,
    update,
    valid: () => !disposed,
    activeId: () => snapshot.activeId,
  });
  const requests = createConversationSessionRequests(
    find,
    update,
    id => `${owner}:${id}`,
    options.retention,
    options.execution,
    {
      requested: false,
      drafts: photoSurface.photoDrafts,
      consent: photoSurface.photoConsent,
      preparation: options.photoPreparation,
    },
    options.coldResume,
    options.ordinaryMemory,
    id => (!disposed && snapshot.activeId === id ? epoch.selection : undefined),
  );
  const restoration = conversationRestorationForOptions(options, find, update);
  const attachExisting = createConversationSessionAttachment({
    retention: options.retention,
    restoration,
    canRestore: Boolean(options.restoreSession),
    canHoldSavedDisplay: Boolean(options.readSavedHistoryDisplay),
    empty,
    snapshot: () => snapshot,
    apply,
    valid: () => !disposed,
  });
  const loadHistory = createConversationHistoryLoader({
    options,
    attach: attachExisting,
    snapshot: () => snapshot,
    lifecycle: () => epoch.lifecycle,
    disposed: () => disposed,
  });
  const retrySave = createConversationRetrySave({
    find,
    update,
    disposed: () => disposed,
    requests,
    restoration,
    options,
  });
  const removal = createConversationSessionRemoval({
    options,
    snapshot: () => snapshot,
    apply,
    update,
    empty,
    find,
    requests,
    restoration,
    disposed: () => disposed,
    lifecycle: () => epoch.lifecycle,
    finalizeDraft: id => {
      photoSurface.photoDrafts.retireSession(id).catch(() => {});
    },
  });
  const dispatch = conversationDispatch({
    options,
    bindSender: (...args) => bindSender(...args),
    beforeSend: options.continuousSession
      ? (...args) => beforeSend!(...args)
      : undefined,
    requests,
    find,
    update,
    selection: { epoch, subscribe: listeners.subscribe },
    current: id => !options.continuousSession || snapshot.activeId === id,
    photoDrafts: photoSurface.photoDrafts,
    disposed: () => disposed,
  });
  function disposeRequestOwnership() {
    epoch.lifecycle++;
    taskState.invalidate();
    taskRefresh.invalidate();
    dispatch.disposeBeforeSend();
    requests.dispose();
    restoration.dispose();
    options.retention?.invalidate();
  }
  const store = {
    ...conversationRecoveryActions({
      options,
      find,
      update,
      restoration,
      taskRefresh,
      disposed: () => disposed,
    }),
    needsCanonicalRetry: restoration.needsCanonicalRetry,
    resumeCold: requests.resumeCold,
    steer: requests.steer,
    ...photoSurface.retain(find, update, requests.reserveUserMessageId),
    attachExisting,
    loadHistory,
    loadOlderHistory: restoration.loadOlder,
    subscribe: listeners.subscribe,
    getSnapshot: () => snapshot,
    ownsActiveSession: (id: number) => !disposed && snapshot.activeId === id,
    dismissOverviewPlainFinal(id: number, messageId: number) {
      if (disposed || snapshot.activeId !== id) return;
      const session = find(id);
      const latest = session.messages.at(-1);
      if (
        session.busy ||
        session.error.trim() ||
        session.dismissedOverviewPlainFinalId === messageId ||
        latest?.role !== 'assistant' ||
        latest.id !== messageId ||
        !latest.overviewPlainFinal
      )
        return;
      update(id, { dismissedOverviewPlainFinalId: messageId });
    },
    setDraft: (id: number, draft: string) =>
      update(id, conversationSessionErrorState.editDraft(find(id), draft)),
    setEntryPrompt: (id: number, entryPrompt?: string) =>
      update(id, { entryPrompt }),
    prepareEntry: taskState.prepareEntry,
    saveTaskCard: taskState.save,
    captureVoiceEnd: taskState.captureVoiceEnd,
    forgetTaskCard: taskState.forgetTaskCard,
    setError: (id: number, error: string) => update(id, { error }),
    reportTaskOwner: taskState.reportTaskOwner,
    selectDailyReport: taskState.selectDailyReport,
    updateVisitQuestionReview: createConversationVisitReviewUpdater(
      () => snapshot,
      update,
      () => disposed,
    ),
    ...createConversationNavigation({
      snapshot: () => snapshot,
      apply,
      empty,
      disposed: () => disposed,
    }),
    remove: (id: number) => {
      photoSurface.directPhotoDrafts.retire(id);
      taskState.invalidateVoiceEnd(id);
      dispatch.cancelBeforeSend(id);
      return removal.remove(id);
    },
    undoRemove: removal.undo,
    cancel: (id: number) => {
      dispatch.cancelBeforeSend(id);
      if (!disposed) requests.cancel(id);
    },
    retrySave,
    refreshAfterSourceDeletionOwned(
      event: S.SourceDeletionEvent,
      deferReloadId?: number,
    ) {
      if (disposed) return;
      const retryIds = invalidateTasks(snapshot, taskState, taskRefresh);
      refreshConversationSources({
        snapshot,
        event,
        deferReloadId,
        options,
        requests,
        restoration,
        refreshTasks: taskRefresh.start,
        retryTaskIds: retryIds,
        update,
        apply: change => apply({ ...snapshot, ...change }),
      });
    },
    invalidateAll() {
      if (disposed) return;
      photoSurface.clear();
      disposeRequestOwnership();
      removal.invalidate();
      apply(initialConversationSnapshot(empty()));
    },
    dispose() {
      photoSurface.clear(true);
      disposed = true;
      listeners.dispose();
      disposeRequestOwnership();
      removal.invalidate();
      if (snapshot.deleted?.handle !== undefined)
        options.retention?.finalize(snapshot.deleted.handle).catch(() => {});
    },
    ...dispatch,
    treatment: conversationTreatmentOwnership(options, () =>
      disposed ? undefined : snapshot,
    ),
    savedReportLease: options.retention?.activeLease ?? (() => undefined),
    toolSourceSessionId: options.retention?.activeIdentity ?? (() => null),
  };
  const policy = continuousConversationPolicy(store, options, update);
  beforeSend = prepareConversationSend({
    select: policy.prepareSend,
    context: restoration.prepareContext,
    protectedPromptHistory: options.useProtectedPromptHistory,
    find,
    current: store.ownsActiveSession,
  });
  bindSender = policy.bindSender;
  return policy;
}
