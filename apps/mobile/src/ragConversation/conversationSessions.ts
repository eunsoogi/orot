import { createConversationLoadedFiles } from './conversationLoadedFiles';
import { invalidateTasks } from './invalidateConversationTaskRefresh';
import { conversationPhotoSurface } from './conversationPhotoSurface';
import { prepareConversationSend } from './conversationSendPreflight';
import { continuousConversationPolicy } from './continuousConversationPolicy';
import { conversationRecoveryActions } from './conversationRecoveryActions';
import { createConversationSessionRequests } from './conversationSessionRequests';
import { conversationDispatch } from './conversationDispatch';
import { createReturnedInputSettlements } from './conversationReturnedInput';
import { carryUnsentText as carry } from './unsentComposer';
import { conversationLiveDisplayActions as liveDisplay } from './conversationLiveDisplayActions';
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
  const files = createConversationLoadedFiles();
  const returns = createReturnedInputSettlements();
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
    const opened = next.activeId !== snapshot.activeId;
    if (opened) {
      epoch.selection++;
      possibilityRollback?.retireSession?.(snapshot.activeId).catch(() => {});
    }
    snapshot = files.keep(carry(options, snapshot, next, returns.carry));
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
    snapshot = files.update(snapshot, id, change, requests.awaitsSave);
    (stream ? listeners.emitStream : listeners.emit)();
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
      preparation: options.photoPreparation,
    },
    options.coldResume,
    options.ordinaryMemory,
    selectionEpoch,
    (id): Promise<void> => restoration.retry(id),
  );
  const { restoration, attachExisting, history, listed, retrySave } =
    createConversationSessionReadPorts({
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
    settlements: returns,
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
    removal.invalidate();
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
    ...history,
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
    ...liveDisplay(activeSessionId, find, update, returns.clear),
    prepareEntry: taskState.prepareEntry,
    saveTaskCard: taskState.save,
    captureVoiceEnd: taskState.captureVoiceEnd,
    forgetTaskCard: taskState.forgetTaskCard,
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
    remove: bindHistoryRemove(listed.removeWith(removal.remove), id => {
      photoSurface.directPhotoDrafts.retire(id);
      taskState.invalidateVoiceEnd(id);
      dispatch.cancelBeforeSend(id);
    }),
    undoRemove: removal.undo,
    confirmRemove: removal.confirm,
    cancel: (id: number) => {
      dispatch.cancelBeforeSend(id);
      if (!disposed) requests.cancel(id);
      options.releaseLiveContext?.();
    },
    retrySave,
    refreshAfterSourceDeletionOwned(
      event: S.SourceDeletionEvent,
      deferReloadId?: number,
    ) {
      if (disposed) return;
      refreshConversationSources({
        snapshot,
        event,
        deferReloadId,
        options,
        requests,
        restoration,
        refreshTasks: taskRefresh.start,
        retryTaskIds: invalidateTasks(snapshot, taskState, taskRefresh),
        refreshTitles: listed.refreshTitles,
        update,
        apply: change => apply({ ...snapshot, ...change }),
      });
    },
    invalidateAll() {
      if (disposed) return;
      photoSurface.clear();
      disposeRequestOwnership();
      apply(initialConversationSnapshot(empty()));
    },
    dispose() {
      photoSurface.clear(true);
      disposed = true;
      listeners.dispose();
      disposeRequestOwnership();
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
    history: restoration,
    protectedPromptHistory: options.useProtectedPromptHistory,
    find,
    current: store.ownsActiveSession,
  });
  bindSender = policy.bindSender;
  return policy;
}
