import type { ConversationSession } from './conversationSessionTypes';
import type { SubscribeRootConversationVisibility } from './ConversationSessionsContext';

import {
  canPaintOverviewDirectPhoto,
  latestOverviewDisplayMessage,
} from './overviewLiveConversationTurn';
import { conversationSessionErrorState } from './conversationSessionErrorState';

export function conversationLiveDisplayActions(
  selectionEpoch: (id: number) => number | undefined,
  find: (id: number) => ConversationSession,
  update: (id: number, change: Partial<ConversationSession>) => void,
  requests: { reserveUserMessageId(): number },
) {
  const ownsActiveSession = (id: number) => selectionEpoch(id) !== undefined;
  const dismissOverviewPlainFinal = (id: number, messageId: number) => {
    if (!ownsActiveSession(id)) return;
    const session = find(id);
    const latest = latestOverviewDisplayMessage(session);
    if (
      session.busy ||
      session.error.trim() ||
      session.dismissedOverviewPlainFinalId === messageId ||
      latest?.role !== 'assistant' ||
      latest.id !== messageId ||
      !latest.overviewPlainFinal ||
      (latest.directPhotoReply && !canPaintOverviewDirectPhoto(session))
    )
      return;
    update(id, { dismissedOverviewPlainFinalId: messageId });
  };
  const setDraft = (id: number, draft: string) =>
    update(id, conversationSessionErrorState.editDraft(find(id), draft));
  // Ordinary local results belong to the mounted transcript only. They
  // never enter session.messages, a retention writer, or inferred history.
  function bindOrdinaryLocalDisplay(id: number) {
    const token = Symbol();
    let rootVisible = true;
    const clear = () => {
      const session = find(id);
      const rows = session?.currentDisplayMessages;
      const remaining = rows?.filter(row => row.localOrdinaryDisplay !== token);
      if (rows && remaining?.length !== rows.length)
        update(id, { currentDisplayMessages: remaining });
    };
    return {
      clear,
      watch(
        subscribe: (listener: () => void) => () => void,
        retire: () => void,
        subscribeRoot?: SubscribeRootConversationVisibility,
      ) {
        let epoch = selectionEpoch(id);
        const stop = subscribe(() => {
          const current = selectionEpoch(id);
          if (current === epoch) return;
          epoch = current;
          retire();
        });
        // The retained composer may never render either visibility edge.
        const root = subscribeRoot?.(visible => {
          rootVisible = visible;
          if (!visible) retire();
        });
        return () => {
          root?.();
          stop();
        };
      },
      begin(draft: string) {
        const epoch = selectionEpoch(id);
        const original = find(id);
        if (
          !rootVisible ||
          epoch === undefined ||
          !original ||
          original.draft !== draft
        )
          return;
        const revision = original.draftEditRevision;
        let spent = false;
        return (answer: string) => {
          const live = find(id);
          if (
            spent ||
            !rootVisible ||
            !answer.trim() ||
            selectionEpoch(id) !== epoch ||
            live?.draft !== draft ||
            live.draftEditRevision !== revision ||
            live.busy ||
            live.preparingSend ||
            live.modelSelectionPending ||
            live.modelSelectionFailed ||
            !canPaintOverviewDirectPhoto(live)
          )
            return;
          spent = true;
          const shown = live.currentDisplayMessages ?? [];
          // Bound this mount to 12 text pairs without evicting photo rows.
          const local = shown.filter(row => row.localOrdinaryDisplay === token);
          const oldestAllowed = local.at(-22)?.id ?? 0;
          update(id, {
            ...conversationSessionErrorState.editDraft(live, ''),
            currentDisplayMessages: [
              ...shown.filter(
                row =>
                  row.localOrdinaryDisplay !== token || row.id >= oldestAllowed,
              ),
              {
                id: requests.reserveUserMessageId(),
                role: 'user',
                content: draft.trim(),
                localOrdinaryDisplay: token,
              },
              {
                id: requests.reserveUserMessageId(),
                role: 'assistant',
                content: answer,
                localOrdinaryDisplay: token,
              },
            ],
          });
        };
      },
    };
  }
  return {
    ownsActiveSession,
    dismissOverviewPlainFinal,
    setDraft,
    bindOrdinaryLocalDisplay,
  };
}
