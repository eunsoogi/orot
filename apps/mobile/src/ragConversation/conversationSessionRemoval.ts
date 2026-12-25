import type { ConversationHistoryRemoveOwner } from './conversationHistoryRemoveOwner';
import { t } from '../i18n';
import { quarantineConversation } from './conversationEmptySession';
import {
  removeConversation,
  undoMemoryConversation,
  undoRetainedConversation,
} from './conversationSessionTransitions';
import type {
  ConversationSession,
  ConversationSessionOptions,
  ConversationSnapshot,
  DeletedConversation,
} from './conversationSessionTypes';
import type { createConversationSessionRequests } from './conversationSessionRequests';
import type { createConversationSessionRestoreState } from './conversationSessionRestoreState';

/** Quarantine private state while durable deletion and undo settle. */
export function createConversationSessionRemoval(input: {
  options: ConversationSessionOptions;
  snapshot: () => ConversationSnapshot;
  apply: (value: ConversationSnapshot | null) => void;
  update: (id: number, change: Partial<ConversationSession>) => void;
  empty: () => ConversationSession;
  find: (id: number) => ConversationSession;
  requests: ReturnType<typeof createConversationSessionRequests>;
  restoration: ReturnType<typeof createConversationSessionRestoreState>;
  disposed: () => boolean;
  lifecycle: () => number;
  finalizeDraft: (id: number) => void;
}) {
  // Another archived conversation can include text derived from this one.
  // Evict those views before Hide; reload their protected transcript only after
  // the database transition resolves. Send history and live turns stay separate.
  const suspendArchivedViews = (removedId: number) => {
    if (!input.options.readSavedHistoryDisplay) return () => {};
    const reload: [number, string][] = [];
    for (const session of input.snapshot().sessions) {
      if (
        session.id === removedId ||
        (!session.savedHistoryDisplay &&
          !session.restoring &&
          !session.historyLoading)
      )
        continue;
      const durableId = input.options.retention?.activeIdentity(session.id);
      input.restoration.invalidatePage(session.id);
      input.update(session.id, {
        savedHistoryDisplay: undefined,
        joinedHistory: undefined,
        historyHasMore: false,
        historyLoading: false,
      });
      if (durableId) reload.push([session.id, durableId]);
    }
    return () => {
      for (const [id, durableId] of reload) {
        if (input.options.retention?.activeIdentity(id) === durableId)
          input.restoration.start(id, durableId).catch(() => {});
      }
    };
  };
  let deleting = false;
  const drafts = new Map<number, string>();
  const removeRetained = async (
    id: number,
    owner?: ConversationHistoryRemoveOwner,
  ) => {
    const { options, requests, restoration } = input;
    if (
      input.disposed() ||
      deleting ||
      (owner &&
        (owner.id !== id ||
          owner.signal.aborted ||
          !owner.isCurrent() ||
          input.snapshot().activeId !== id)) ||
      !input.snapshot().sessions.some(session => session.id === id)
    )
      return;
    if (!drafts.has(id)) drafts.set(id, input.find(id).draft);
    const started = input.lifecycle();
    deleting = true;
    let exactHide =
      owner && options.possibilityRollback?.prepareHistoryHide(id, owner);
    options.retention!.prepareRemoval(id);
    if (exactHide) {
      if (!exactHide.stopLive()) exactHide = undefined;
    } else requests.abandon(id);
    restoration.forget(id);
    input.update(id, quarantineConversation());
    const reloadArchivedViews = suspendArchivedViews(id);
    try {
      const handle = await (exactHide
        ? exactHide.hide()
        : options.retention!.hide(id));
      // Losing the live caller cannot authorize permanent deletion of an
      // already-hidden entry whose Undo was never presented.
      if (input.disposed() || input.lifecycle() !== started) return;
      drafts.delete(id);
      requests.forgetSaves(id);
      input.update(id, { ...quarantineConversation(), busy: false });
      input.apply(
        removeConversation(input.snapshot(), id, input.empty, handle),
      );
    } catch {
      if (exactHide) {
        const current = () =>
          !input.disposed() && input.lifecycle() === started;
        const offered =
          current() &&
          (await exactHide.takeRollback(current).catch(() => undefined));
        if (!offered || !current()) await exactHide.retire().catch(() => {});
        if (current()) {
          if (offered) {
            input.update(id, {
              quarantined: false,
              busy: false,
              unsavedCount: offered.status === 'retry-offered' ? 1 : 0,
              ...(offered.status === 'already-committed'
                ? { possibilityRollbackStamp: offered.stamp }
                : {}),
            });
          }
          input.update(id, {
            busy: false,
            error: t('ragConversation.conversation.deleteFailed'),
            deletionError: t('ragConversation.conversation.deleteFailed'),
          });
        }
        return;
      }
      if (input.lifecycle() !== started) return;
      let activeId: string | null = null;
      try {
        activeId = await options.retention!.resumeIfActive(id);
      } catch {
        /* Unknown state stays quarantined. */
      }
      if (input.lifecycle() !== started) return;
      if (activeId && !input.disposed()) {
        input.update(id, {
          quarantined: false,
          draft: input.find(id).draft || drafts.get(id) || '',
          restoreAfterRetry: true,
        });
        drafts.delete(id);
        if (options.restoreSession) await restoration.start(id, activeId);
        else input.update(id, { restoreFailed: true });
        if (input.lifecycle() !== started) return;
        requests.resumeSaves(id);
        input.update(id, {
          restoreAfterRetry: Boolean(input.find(id).unsavedCount),
        });
      }
      input.update(id, {
        busy: false,
        error: t('ragConversation.conversation.deleteFailed'),
        deletionError: t('ragConversation.conversation.deleteFailed'),
      });
    } finally {
      if (input.lifecycle() === started) {
        deleting = false;
        if (!input.disposed()) reloadArchivedViews();
      }
    }
  };
  const undoRetained = async () => {
    const deleted = input.snapshot().deleted;
    if (
      input.disposed() ||
      deleting ||
      !deleted ||
      deleted.handle === undefined
    )
      return;
    const started = input.lifecycle();
    deleting = true;
    try {
      if (deleted.handle?.version != null && !input.options.restoreSession)
        throw new Error('Conversation restoration is unavailable.');
      await input.options.retention!.undo(deleted.session.id, deleted.handle);
      if (input.disposed() || input.lifecycle() !== started) return;
      input.apply(undoRetainedConversation(input.snapshot(), deleted));
      if (deleted.handle?.version != null)
        await input.restoration.start(deleted.session.id, deleted.handle.id);
    } catch {
      if (input.lifecycle() !== started) return;
      input.update(input.snapshot().activeId, {
        error: t('ragConversation.conversation.restoreFailed'),
        deletionError: t('ragConversation.conversation.restoreFailed'),
      });
    } finally {
      if (input.lifecycle() === started) deleting = false;
    }
  };
  return {
    invalidate() {
      drafts.clear();
      deleting = false;
      input.options.releaseLiveContext?.();
    },
    remove(id: number, owner?: ConversationHistoryRemoveOwner) {
      if (input.disposed()) return;
      if (input.options.retention) return removeRetained(id, owner);
      if (!input.snapshot().sessions.some(session => session.id === id)) return;
      const previous = input.snapshot().deleted;
      if (previous) input.finalizeDraft(previous.session.id);
      input.requests.cancel(id);
      input.requests.forgetSaves(id);
      input.apply(removeConversation(input.snapshot(), id, input.empty));
    },
    async confirm(expected: DeletedConversation) {
      const { retention } = input.options;
      const snapshot = input.snapshot();
      // An alert opened for an earlier Undo entry cannot authorize the latest one.
      if (
        !retention ||
        input.disposed() ||
        deleting ||
        snapshot.deleted !== expected ||
        expected.handle === undefined
      )
        return;
      const started = input.lifecycle();
      deleting = true;
      try {
        if (!(await retention.finalize(expected.handle)))
          throw new Error('The hidden conversation was not finalized.');
        if (input.disposed() || input.lifecycle() !== started) return;
        input.finalizeDraft(expected.session.id);
        input.apply({
          ...input.snapshot(),
          deleted: expected.previous ?? null,
        });
      } catch {
        if (input.disposed() || input.lifecycle() !== started) return;
        input.update(input.snapshot().activeId, {
          deletionError: t('ragConversation.conversation.deleteFailed'),
        });
      } finally {
        if (input.lifecycle() === started) deleting = false;
      }
    },
    undo() {
      if (input.disposed()) return;
      if (input.options.retention) return undoRetained();
      input.apply(undoMemoryConversation(input.snapshot()));
    },
  };
}
