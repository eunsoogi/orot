import { admittedDisplayLease } from './conversationSavedHistoryDisplay';
import { showAttachedConversation } from './conversationRestoreSelectionPlan';
import {
  createCanonicalHistoryRetry,
  type CanonicalRetryStore,
} from './canonicalHistoryRetry';
import { createConversationWarmAdmission } from './conversationWarmAdmission';
import { createEarlierConversationSend } from './earlierConversationSend';
import { reportConversationNavigation } from './reportConversationNavigation';
import {
  createConversationRootRestoreOwnership,
  createRootRestoreVisibility,
  ownedArchiveRestore,
} from './conversationRootRestoreOwnership';
import {
  activeRestoringConversation,
  conversationSelectionReady,
  type InterruptedConversation,
  type SelectionOrigin,
  type ContinuousConversationStore,
} from './conversationSelectionReady';
import type { SourceDeletionEvent } from '../storage/localDataClearEvents';
import type {
  ConversationSession,
  ConversationSessionOptions,
} from './conversationSessionTypes';
const settled = { modelSelectionPending: false, modelSelectionFailed: false };
export function continuousConversationPolicy<
  T extends ContinuousConversationStore & CanonicalRetryStore,
>(
  store: T,
  options: ConversationSessionOptions,
  update: (id: number, change: Partial<ConversationSession>) => void,
) {
  let model: { providerId: string; modelId: string } | undefined;
  let pending: Promise<void> | undefined;
  let controller: AbortController | undefined;
  let epoch = 0;
  let disposed = false;
  let interrupted: InterruptedConversation | undefined;
  const enabled = Boolean(options.continuousSession);
  const rootRestore = createConversationRootRestoreOwnership();
  const holdArchive = Boolean(options.readSavedHistoryDisplay);
  const activeRestoration = () =>
    activeRestoringConversation(store.getSnapshot(), options.retention);
  const cancelSelection = () => {
    ++epoch;
    controller?.abort();
    pending = undefined;
  };
  const cancelConfirming = () => {
    rootRestore.clear();
    cancelSelection();
    update(store.getSnapshot().activeId, { modelSelectionPending: false });
  };
  const abandonInitial = (recover = false) => {
    const target = rootRestore.target;
    if (!target) return undefined;
    const id = store.getSnapshot().activeId;
    const active = recover ? activeRestoration() : undefined;
    interrupted = active && model ? { ...active, model } : undefined;
    cancelConfirming();
    return store.toolSourceSessionId(id) === target.id ? id : undefined;
  };
  const synchronizeModel = (
    refresh = false,
    recovery?: 'restart-interrupted-initial-page',
    origin?: SelectionOrigin,
  ): Promise<void> => {
    if (!enabled || disposed) return Promise.resolve();
    if (pending && !refresh && origin !== 'report') return pending;
    const resume = refresh && recovery && resumeRootRestore();
    if (resume) return resume;
    if (refresh && recovery) {
      const active = activeRestoration();
      if (pending && active && model) interrupted = { ...active, model };
    } else if (refresh) interrupted = undefined;
    rootRestore.clear();
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    const nav =
      origin === 'report' && reportLane
        ? reportConversationNavigation(store, controller)
        : undefined;
    const version = ++epoch;
    const current = () =>
      version === epoch && !signal.aborted && nav?.current() !== false;
    const { activeId, sessions } = store.getSnapshot();
    const admitted = sessions.find(item => item.id === activeId);
    const keepDisplay =
      origin && admittedDisplayLease(admitted, options.retention);
    update(activeId, {
      modelSelectionPending: true,
      modelSelectionFailed: false,
      modelSelectionKeepsDisplay: Boolean(keepDisplay),
    });
    const work = (async () => {
      try {
        const select = origin === 'report' && options.continuousReportSession;
        const target = await (select || options.continuousSession!)(signal);
        keepDisplay?.withholdUnless(target, () => {
          if (current())
            update(activeId, { modelSelectionKeepsDisplay: false });
        });
        if (!current()) return;
        model = target.model;
        if (earlier.keepsShown(activeId, target.id, origin))
          return update(activeId, settled);
        const leaveShown = earlier.leaving(activeId, origin, nav);
        const archive = ownedArchiveRestore({
          root: rootRestore,
          store,
          holdArchive,
          target,
          signal,
          current,
          retention: options.retention,
          beforeActivation: leaveShown,
        });
        const existing = store
          .getSnapshot()
          .sessions.find(
            session => store.toolSourceSessionId(session.id) === target.id,
          );
        if (existing) {
          const changed = await showAttachedConversation(
            { store, target, current, signal, restart: archive.restart },
            existing,
            options.retention?.activeLease(existing.id),
            recovery ? interrupted : undefined,
            activeId,
            leaveShown,
          );
          if (changed === undefined) return;
          interrupted = undefined;
          return update(activeId, {
            ...(existing.id === activeId &&
              changed && { modelSelectionAdmissionRevision: version }),
            ...settled,
          });
        }
        interrupted = undefined;
        store.cancel(activeId);
        await archive.attach();
        if (current()) update(activeId, settled);
      } catch {
        if (current())
          update(store.getSnapshot().activeId, {
            ...settled,
            modelSelectionFailed: true,
          });
      }
    })();
    pending = work;
    work
      .finally(() => {
        if (pending === work) pending = undefined;
        nav?.finish(version === epoch, update);
      })
      .catch(() => {});
    return work;
  };
  const earlier = createEarlierConversationSend(
    { store, options, update },
    () => synchronizeModel(true, undefined, 'send'),
    cancelConfirming,
  );
  const redo = () => synchronizeModel(true, 'restart-interrupted-initial-page');
  const { resume: resumeRootRestore, setVisible: setRootConversationVisible } =
    createRootRestoreVisibility(
      rootRestore,
      options.continuousSession!,
      activeRestoration,
      redo,
      () => Boolean(interrupted && !pending),
    );
  const retireSelection = () => {
    earlier.reset();
    rootRestore.clear();
    interrupted = undefined;
    cancelSelection();
  };
  const readiness = (lane: 'send' | 'report') =>
    conversationSelectionReady({
      enabled,
      snapshot: store.getSnapshot,
      synchronize: () => synchronizeModel(false, undefined, lane),
      controller: () => controller,
      disposed: () => disposed,
      cancel: cancelConfirming,
    });
  const reportLane = options.continuousReportSession && 'report';
  const recoverReportSelection = readiness(reportLane || 'send');
  const selectionEpoch = () => (pending || disposed ? -1 : epoch);
  const warm = createConversationWarmAdmission(
    store,
    options,
    selectionEpoch,
    readiness('send'),
    update,
    recoverReportSelection,
  );
  return {
    ...store,
    ...earlier.actions,
    continuous: enabled,
    readPreviousDisplay: options.readPreviousDisplay,
    synchronizeModel,
    recoverReportSelection,
    supportsOwnedReportLease: Boolean(reportLane),
    retryRestore: createCanonicalHistoryRetry(
      store,
      options,
      rootRestore.captureVisibility,
      selectionEpoch,
      update,
    ),
    setRootConversationVisible,
    cancel(id: number) {
      earlier.stop(id);
      if (store.getSnapshot().activeId === id) abandonInitial();
      store.cancel(id);
    },
    remove(...args: Parameters<ContinuousConversationStore['remove']>) {
      if (store.getSnapshot().activeId === args[0]) abandonInitial();
      return store.remove(...args);
    },
    refreshAfterSourceDeletion(...event: SourceDeletionEvent) {
      const deferReloadId = abandonInitial(true);
      store.refreshAfterSourceDeletionOwned(event, deferReloadId);
      if (interrupted && rootRestore.visible) redo().catch(() => {});
    },
    create: () => {
      if (!enabled) store.create();
    },
    prepareSend: warm.prepare,
    bindSender: warm.binder(() => (enabled ? model : undefined)),
    invalidateAll() {
      retireSelection();
      store.invalidateAll();
    },
    dispose() {
      disposed = true;
      retireSelection();
      store.dispose();
    },
  };
}
