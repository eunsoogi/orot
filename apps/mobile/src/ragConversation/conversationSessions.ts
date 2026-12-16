import { conversationSessionErrorState } from './conversationSessionErrorState';
import { invalidateTasks } from './invalidateConversationTaskRefresh';
import { conversationPhotoSurface } from './conversationPhotoSurface';
import { prepareConversationSend } from './conversationSendPreflight';
import { continuousConversationPolicy } from './continuousConversationPolicy';
import { conversationRecoveryActions } from './conversationRecoveryActions';
import { createConversationSessionRequests } from './conversationSessionRequests';
import { conversationDispatch } from './conversationDispatch';
import { conversationLiveDisplayActions } from './conversationLiveDisplayActions';
import type * as S from './conversationSessionTypes';
import { refreshConversationSources } from './conversationSourceRefresh';
import { createConversationListeners } from './conversationListeners';
import { createConversationVisitReviewUpdater } from './conversationVisitReviewUpdate';
import {
  createConversationSessionSeed,
  initialConversationSnapshot,
} from './conversationEmptySession';
import { createConversationNavigation } from './conversationSessionTransitions';
import { conversationTreatmentOwnership } from './conversationTreatmentOwnership';
import {
  bindHistoryRemove,
  createDefaultPossibilityRollback as rollbackFor,
  publishPossibilityRollbackStamp,
} from './createDefaultPossibilityRollback';
import { createConversationSessionRemoval } from './conversationSessionRemoval';
import { createConversationSessionReadPorts } from './createConversationSessionReadPorts';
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
  const activeSessionId = () => !disposed && snapshot.activeId;
  const selectionEpoch = (id: number) =>
    activeSessionId() === id ? epoch.selection : undefined;
  const photoSurface = conversationPhotoSurface(options, activeSessionId);
  const apply = (next: S.ConversationSnapshot | null) => {
    if (!next) return;
    if (next.activeId !== snapshot.activeId) {
      epoch.selection++;
      possibilityRollback?.retireSession?.(snapshot.activeId).catch(() => {});
    }
    const opened = next.activeId !== snapshot.activeId;
    snapshot = next;
    // A saved conversation listed in History reads its content only when it
    // opens; start before publishing so no frame shows it unrestored.
    if (opened && !disposed) listed?.open(next.activeId);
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
    selectionEpoch,
  );
  const {
    restoration,
    attachExisting,
    loadHistory,
    loadMoreHistory,
    historyHasMore,
    historyUnlisted,
    listed,
    retrySave,
  } = createConversationSessionReadPorts({
    options,
    find,
    update,
    empty,
    apply,
    requests,
    snapshot: () => snapshot,
    lifecycle: () => epoch.lifecycle,
    valid: () => !disposed,
  });
  const possibilityRollback = rollbackFor(options, requests, activeSessionId);
  const removal = createConversationSessionRemoval({
    options: { ...options, possibilityRollback },
    snapshot: () => snapshot,
    apply,
    update,
    empty,
    find,
    requests,
    restoration,
    disposed: () => disposed,
    lifecycle: () => epoch.lifecycle,
    finalizeDraft: id =>
      photoSurface.photoDrafts.retireSession(id).catch(() => {}),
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
    possibilityRollback?.retireSession?.(snapshot.activeId).catch(() => {});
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
    loadMoreHistory,
    historyHasMore,
    historyUnlisted,
    loadOlderHistory: restoration.loadOlder,
    subscribe: listeners.subscribe,
    getSnapshot: () => snapshot,
    possibilityRollback,
    publishPossibilityRollbackStamp: publishPossibilityRollbackStamp(
      activeSessionId,
      find,
      update,
    ),
    selectionEpoch,
    ...conversationLiveDisplayActions(activeSessionId, find, update),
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
    remove: bindHistoryRemove(
      (id, removeOwner) => {
        // An unopened row owns its saved conversation only for this removal.
        if (find(id)?.listed && !listed.adopt(id)) {
          // The same conversation is already open in another row.
          apply({
            ...snapshot,
            sessions: snapshot.sessions.filter(item => item.id !== id),
          });
          return undefined;
        }
        return removal.remove(id, removeOwner);
      },
      id => {
        photoSurface.directPhotoDrafts.retire(id);
        taskState.invalidateVoiceEnd(id);
        dispatch.cancelBeforeSend(id);
      },
    ),
    undoRemove: removal.undo,
    confirmRemove: removal.confirm,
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
