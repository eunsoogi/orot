import { t } from '../i18n';
import { getRagConversationCopy } from './copy';
import type { ConversationSession } from './conversationSessionTypes';

/** The first question names a conversation. A reopened saved conversation
 * keeps its saved title, as History lists it. */
export function conversationQuestionTitle(
  session: Pick<ConversationSession, 'title' | 'savedHistoryDisplay'>,
  question: string,
  hasEarlierRows: boolean,
) {
  return hasEarlierRows ||
    (session.savedHistoryDisplay?.length &&
      session.title !== getRagConversationCopy().newConversation)
    ? session.title
    : (question || t('ragConversation.photo.message')).slice(0, 36);
}
