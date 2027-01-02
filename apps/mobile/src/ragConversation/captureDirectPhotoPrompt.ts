import type { ConversationSessions } from './conversationSessionTypes';

/** Freeze the exact draft revision before review. Accepting a photo Send consumes only
 * that draft, and a failed delivery may restore it only in the untouched cleared slot. */
export function captureDirectPhotoPrompt(
  store: ConversationSessions,
  sessionId: number,
) {
  const read = () =>
    store.getSnapshot().sessions.find(row => row.id === sessionId);
  const original = read();
  const prompt = original?.draft ?? '';
  const same = () => {
    const row = read();
    return (
      !!original &&
      !!row &&
      row.draft === prompt &&
      row.draftEditRevision === original.draftEditRevision
    );
  };
  let accepted = false;
  let clearedRevision: number | undefined;
  const untouched = () => {
    const row = read();
    return (
      clearedRevision !== undefined &&
      row?.draft === '' &&
      row.draftEditRevision === clearedRevision
    );
  };
  return {
    prompt,
    current: () => accepted || same(),
    untouched,
    accept(start: (draft: string, revision: number | undefined) => boolean) {
      if (accepted || !same() || !start(prompt, original?.draftEditRevision))
        return false;
      accepted = true;
      if (prompt) clearedRevision = (original!.draftEditRevision ?? 0) + 1;
      return true;
    },
    restore() {
      // Programmatic prompt return must not dismiss a terminal failure notice.
      if (untouched()) store.restoreDraft(sessionId, prompt);
      clearedRevision = undefined;
    },
  };
}
