import { ownsAttachment } from './conversationAttachmentRoute';
import { conversationComposerDisabled } from './conversationComposerDisabled';
import type { ConversationSessions } from './conversationSessionTypes';

/** Whether this composer may open a picker or send a held choice. A held choice
 * itself does not depend on any of this: it stays until it is sent or removed. */
export function ownComposerDocumentScope({
  store,
  id,
  enabled,
  entry,
  modelRevision,
  purpose,
  sending = false,
  ordinary = true,
}: {
  store: ConversationSessions;
  id: number;
  enabled: boolean;
  entry?: () => boolean;
  modelRevision?: number;
  /** An open picker stays through the app switcher and a lock. */
  purpose?: 'display';
  /** A running Send already holds the session and passed the first check. */
  sending?: boolean;
  /** Everything but a file belongs to an ordinary question only. */
  ordinary?: boolean;
}) {
  const { activeId, sessions } = store.getSnapshot();
  const session = sessions.find(item => item.id === id);
  return (
    modelRevision !== undefined &&
    // A running Send goes on behind another screen or conversation, and while
    // the app is away. Its request, its source and its consent still end it.
    (sending ||
      (enabled &&
        activeId === id &&
        ownsAttachment(store.directPhotoDrafts, entry, purpose))) &&
    !!session &&
    !session.quarantined &&
    (!ordinary ||
      (!session.leaseRefreshRequired &&
        !session.dailyReport &&
        !session.entryIntent)) &&
    // The check of a Send repeats a failed check of the model or the history,
    // and a check that only runs again does not close an open picker.
    (purpose === 'display'
      ? !session.restoreFailed
      : !conversationComposerDisabled(session, store.continuous && !sending)) &&
    (sending ||
      (!session.busy &&
        !session.preparingSend &&
        !store.directPhotoDrafts.read(id) &&
        store.photoDrafts.get(id).status === 'empty'))
  );
}
