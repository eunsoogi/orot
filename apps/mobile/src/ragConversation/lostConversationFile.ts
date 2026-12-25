import { t } from '../i18n';
import type { ConversationSessions } from './conversationSessionTypes';

/** Call this when a file Send starts. Use the result when something other than
 * the person ended that Send after the single-use read: its text is back in the
 * composer, but the file is gone and has to be chosen again. An app that was left
 * or locked shows nothing new, so the person reads it after the return. */
export function tellLostFile(store: ConversationSessions, id: number) {
  const { directPhotoDrafts } = store;
  const { documents } = directPhotoDrafts;
  const find = (session: number) =>
    store.getSnapshot().sessions.find(item => item.id === session);
  const text = find(id)?.draft.trim() ?? '';
  const cleared = documents.cleared();
  return () =>
    directPhotoDrafts.whenActive(() => {
      const { activeId } = store.getSnapshot();
      // A deleted conversation or a clear of all data took the text along, and
      // a file that was chosen since then has replaced the lost one.
      if (
        documents.cleared() !== cleared ||
        documents.find('file') ||
        !find(id) ||
        !(activeId === id || find(activeId)?.draft.includes(text))
      )
        return;
      store.refuseSend(activeId, t('ragConversation.file.unavailable'));
    });
}
