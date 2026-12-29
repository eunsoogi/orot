import type {
  ConversationSession,
  ConversationSessionOptions,
  ConversationSnapshot,
} from './conversationSessionTypes';
import type { createConversationSessionRestoreState } from './conversationSessionRestoreState';
import { t } from '../i18n';
import { sessionError } from './conversationError';
import { savedSessionTitleText } from './conversationSavedTitle';
import type { ListConversationSessions } from './conversationHistoryLoader';

/** History rows for saved conversations that have not been opened. A row holds
 * its durable identity, last activity time and saved title; its turns are read
 * only once it becomes active, where the existing restore path runs. The title
 * stays the same once open. */
export function createConversationListedSessions(input: {
  options: ConversationSessionOptions;
  restoration: ReturnType<typeof createConversationSessionRestoreState>;
  empty: () => ConversationSession;
  snapshot: () => ConversationSnapshot;
  apply: (snapshot: ConversationSnapshot) => void;
  update: (id: number, change: Partial<ConversationSession>) => void;
  valid: () => boolean;
}) {
  const { options, snapshot } = input;
  /** Append one page of rows without changing the selection. */
  const list = (
    items: Awaited<ReturnType<ListConversationSessions>>['items'],
  ) => {
    if (!input.valid()) return;
    const previous = snapshot();
    input.apply({
      ...previous,
      sessions: [
        ...previous.sessions,
        ...items.map(item => ({
          ...input.empty(),
          title: savedSessionTitleText(item.title),
          createdAt: item.updatedAt,
          listed: { id: item.id, version: item.version },
        })),
      ],
    });
  };
  /** Give a listed row its durable slot. Returns false if it cannot own it. */
  const adopt = (id: number) => {
    const retention = options.retention;
    const session = snapshot().sessions.find(item => item.id === id);
    const listed = session?.listed;
    if (!listed || !retention?.attachListed || !input.valid()) return false;
    if (retention.activeIdentity(id) === listed.id) return true;
    // Another flow (a notification, a reminder) opened the same conversation.
    if (
      snapshot().sessions.some(
        item =>
          item.id !== id && retention.activeIdentity(item.id) === listed.id,
      )
    )
      return false;
    try {
      retention.attachListed(id, listed.id, listed.version);
      return true;
    } catch {
      return false;
    }
  };
  const fail = (id: number) =>
    input.update(id, {
      listed: undefined,
      restoreFailed: true,
      ...sessionError(t('ragConversation.history.restoreFailed')),
    });
  /** The active row restores now, with the same checks as an attached session. */
  const open = (id: number) => {
    const session = snapshot().sessions.find(item => item.id === id);
    const listed = session?.listed;
    if (!listed || session.quarantined) return;
    if (!adopt(id)) {
      const owner = snapshot().sessions.find(
        item =>
          item.id !== id &&
          options.retention?.activeIdentity(item.id) === listed.id,
      );
      if (!owner) return fail(id);
      // Show the conversation that already owns it in place of this row.
      const current = snapshot();
      input.apply({
        ...current,
        activeId: current.activeId === id ? owner.id : current.activeId,
        sessions: current.sessions.filter(item => item.id !== id),
      });
      return;
    }
    const durableId = listed.id;
    input.update(id, {
      listed: undefined,
      restoring: true,
      restoreFailed: false,
    });
    const stillAttached = () =>
      input.valid() &&
      options.retention?.activeIdentity(id) === durableId &&
      snapshot().sessions.some(item => item.id === id && !item.quarantined);
    input.restoration
      .start(id, durableId, undefined, stillAttached)
      .catch(() => {});
  };
  /** An unopened row owns its saved conversation only for its removal. */
  const removeWith =
    <Owner, Result>(
      remove: (id: number, owner?: Owner) => Result | undefined,
    ) =>
    (id: number, owner?: Owner) => {
      if (
        !snapshot().sessions.find(item => item.id === id)?.listed ||
        adopt(id)
      )
        return remove(id, owner);
      // The same conversation is already open in another row.
      const current = snapshot();
      input.apply({
        ...current,
        sessions: current.sessions.filter(item => item.id !== id),
      });
      return undefined;
    };
  return { list, adopt, open, removeWith };
}
