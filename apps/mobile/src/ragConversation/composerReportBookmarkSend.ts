import { dispatchConversationMessage } from './conversationVisitDispatch';
import {
  currentReportBookmarkOwner,
  handleExplicitDailyReportBookmark,
  type ReportBookmarkOwner,
} from './explicitDailyReportBookmark';
import { handleExplicitVisitQuestionsBookmark } from './explicitVisitQuestionsBookmark';
import { semanticReportBookmarkSender } from './semanticReportBookmarkSender';

/** The regular composer retains its existing route and provider dispatch. */
export function composerSendWithReportBookmark(
  store: Parameters<typeof dispatchConversationMessage>[0],
  id: Parameters<typeof dispatchConversationMessage>[1],
  current: ReportBookmarkOwner['current'],
  send: Parameters<typeof dispatchConversationMessage>[2],
  prepare: Parameters<typeof dispatchConversationMessage>[3],
) {
  return () => {
    if (current && !current()) return;
    const owner = { store, id, current };
    if (
      handleExplicitVisitQuestionsBookmark(owner, () =>
        currentReportBookmarkOwner(owner),
      ) ||
      handleExplicitDailyReportBookmark(owner)
    )
      return;
    if (store.sendInCurrentConversation(id, current)) return;
    const bound = semanticReportBookmarkSender(store, id, current, send);
    return dispatchConversationMessage(
      store,
      id,
      bound.send,
      prepare,
      current,
    ).finally(bound.close);
  };
}
