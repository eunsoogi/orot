import type { ConversationSessions } from './conversationSessionTypes';

/**
 * Owns the composer draft for one selected-file turn. Call it just before
 * `store.send`.
 *
 * The store returns only the trimmed question to the composer when a turn
 * stops or fails. In that same store change, this puts back what the composer
 * held instead: the exact text the user sent, or a newer edit the user made
 * while the turn was running. Ownership is the turn's own user message, not
 * the draft text, so a turn that settles late never writes over a draft that
 * belongs to newer typing or to a later turn.
 */
export function ownConversationFileDraft(
  store: ConversationSessions,
  id: number,
  question: string,
  exactDraft: string,
) {
  const find = () => store.getSnapshot().sessions.find(item => item.id === id);
  let turnMessageId: number | undefined;
  // The draft as of the last store change, before the store's own restore.
  let lastDraft = '';
  let stopped = false;
  let unsubscribe = () => {};
  const stop = () => {
    stopped = true;
    unsubscribe();
  };

  const observe = () => {
    if (stopped) return;
    const session = find();
    if (!session) return stop();
    if (turnMessageId === undefined) {
      // The turn starts by clearing the draft and adding its pending message.
      const started = session.messages.find(
        message =>
          message.role === 'user' &&
          message.deliveryPending &&
          message.content === question,
      );
      if (!started) return;
      turnMessageId = started.id;
    }
    const turn = session.messages.find(message => message.id === turnMessageId);
    // A later turn replaced this one, or the history was cleared.
    if (!turn) return stop();
    if (turn.failed) {
      stop();
      const wanted = lastDraft || exactDraft;
      if (session.draft !== wanted) store.setDraft(id, wanted);
      return;
    }
    lastDraft = session.draft;
  };

  unsubscribe = store.subscribe(observe);
  return {
    /** After `store.send`: an answered or never-started turn restores nothing. */
    settle(answered: boolean) {
      if (answered || turnMessageId === undefined) stop();
    },
  };
}
