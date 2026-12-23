import type {
  ConversationSession,
  ConversationSnapshot,
} from './conversationSessionTypes';

/** Two unsent texts share one composer without losing either. */
export const joinedDrafts = (first: string, second: string) =>
  [first, second].filter(Boolean).join('\n\n');

/** Text that already waited in a conversation steps aside while another message
 * is sent there. Put it back once that send ends, before any newer text. */
export function returnHeldDraft(
  input: {
    store: {
      getSnapshot(): ConversationSnapshot;
      subscribe(listener: () => void): () => void;
    };
    update: (id: number, change: Partial<ConversationSession>) => void;
  },
  id: number,
  held: string | undefined,
  working: () => boolean,
) {
  if (!held) return;
  let stop = () => {};
  const settle = () => {
    if (working()) return false;
    stop();
    const session = input.store
      .getSnapshot()
      .sessions.find(item => item.id === id);
    if (session)
      input.update(id, {
        draft: joinedDrafts(held, session.draft),
        draftEditRevision: (session.draftEditRevision ?? 0) + 1,
      });
    return true;
  };
  if (!settle()) stop = input.store.subscribe(settle);
}
