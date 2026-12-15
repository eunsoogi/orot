import type { ConversationSessions } from './conversationSessionTypes';

/**
 * Owns the composer draft for one selected-file turn. Call it just before
 * `store.send`.
 *
 * When the store restores a trimmed question on failure or stop, restore
 * the exact input or the user's latest edit in the same notification.
 * Release ownership as soon as this turn's message fails so a late result
 * cannot overwrite newer typing or a later turn.
 */
export function ownConversationFileDraft(
  store: ConversationSessions,
  id: number,
  question: string,
  exactDraft: string,
) {
  const find = () => store.getSnapshot().sessions.find(item => item.id === id);
  let turnMessageId: number | undefined;
  let revisionAtStart = 0;
  let draftToRestore = exactDraft;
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
      revisionAtStart = session.draftEditRevision ?? 0;
    }
    const turn = session.messages.find(message => message.id === turnMessageId);
    // A later turn replaced this one, or the history was cleared.
    if (!turn) return stop();
    if (turn.failed) {
      stop();
      if (session.draft !== draftToRestore) store.setDraft(id, draftToRestore);
      return;
    }
    // The automatic clear leaves the revision unchanged. A later edit can
    // intentionally leave an empty draft, which must survive a failed send.
    if ((session.draftEditRevision ?? 0) !== revisionAtStart)
      draftToRestore = session.draft;
  };

  unsubscribe = store.subscribe(observe);
  return {
    /** After `store.send`: an answered or never-started turn restores nothing. */
    settle(answered: boolean) {
      if (answered || turnMessageId === undefined) stop();
    },
  };
}
