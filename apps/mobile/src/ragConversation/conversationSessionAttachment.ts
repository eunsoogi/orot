import type {
  ConversationSession,
  ConversationSnapshot,
  ConversationSessionOptions,
} from './conversationSessionTypes';
import type { createConversationSessionRestoreState } from './conversationSessionRestoreState';
import type { ConversationInitialPageAdmission } from './conversationHistoryPage';
import { observeOptInConversationHistory as observe } from '../providers/conversationHistoryDiagnostic';
import { addConversation } from './conversationSessionTransitions';

/** Last step before a newly attached session is shown; it may return the
 * unsent composer text that session starts with. */
export type ConversationBeforeActivation = (
  id: number,
) => Partial<ConversationSession> | void;

/** Attach an existing durable identity before exposing its freshly restored transcript. */
export function createConversationSessionAttachment(input: {
  retention?: ConversationSessionOptions['retention'];
  restoration: ReturnType<typeof createConversationSessionRestoreState>;
  canRestore: boolean;
  canHoldSavedDisplay?: boolean;
  empty: () => ConversationSession;
  snapshot: () => ConversationSnapshot;
  apply: (snapshot: ConversationSnapshot) => void;
  valid: () => boolean;
}) {
  return async (
    durableId: string,
    version: number,
    updatedAt: string,
    select = true,
    isCurrent: () => boolean = () => true,
    signal?: AbortSignal,
    initialAdmission?: ConversationInitialPageAdmission,
    beforeActivation?: ConversationBeforeActivation,
  ) => {
    const valid = () => input.valid() && isCurrent() && !signal?.aborted;
    if (
      !input.retention ||
      !input.canRestore ||
      !valid() ||
      (initialAdmission && (!select || !input.canHoldSavedDisplay))
    )
      throw new Error('Conversation restoration is unavailable.');
    if (!Number.isFinite(Date.parse(updatedAt)))
      throw new Error('Conversation session date is invalid.');
    const session = input.empty();
    const retention = input.retention;
    const attach = () =>
      retention.attachExisting(session.id, durableId, version, valid);
    if (input.canHoldSavedDisplay)
      await observe('history_display_admission', attach, signal);
    else await attach();
    if (!valid() || input.retention.activeIdentity(session.id) !== durableId) {
      input.retention.discardUnpublished?.(session.id, durableId, version);
      throw new Error('Conversation restoration was cancelled.');
    }
    // This may change the shown session, so take the snapshot afterwards.
    const carried = select ? beforeActivation?.(session.id) : undefined;
    const previous = input.snapshot();
    const next = addConversation(previous, {
      ...session,
      ...carried,
      createdAt: updatedAt,
      restoring: true,
    });
    input.apply(select ? next : { ...next, activeId: previous.activeId });
    // Listeners may clear or delete the session synchronously during publication.
    const stillAttached = () =>
      valid() &&
      input.retention!.activeIdentity(session.id) === durableId &&
      input
        .snapshot()
        .sessions.some(item => item.id === session.id && !item.quarantined);
    if (!stillAttached())
      throw new Error('Conversation restoration was cancelled.');
    const admission = initialAdmission && {
      async wait(readSignal: AbortSignal) {
        const assertAdmitted = await initialAdmission.wait(readSignal);
        return () => {
          assertAdmitted();
          const snapshot = input.snapshot();
          const lease = input.retention?.activeLease(session.id);
          if (
            !stillAttached() ||
            snapshot.activeId !== session.id ||
            lease?.id !== durableId ||
            lease.version !== version ||
            snapshot.sessions.find(item => item.id === session.id)
              ?.leaseRefreshRequired
          )
            throw new Error('Conversation restoration was cancelled.');
        };
      },
    };
    await input.restoration.start(
      session.id,
      durableId,
      signal,
      stillAttached,
      admission,
    );
    if (!stillAttached())
      throw new Error('Conversation restoration was cancelled.');
    return session.id;
  };
}
