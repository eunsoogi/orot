import { useRef, useState } from 'react';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { sendExplicitHealthSummaryQuickPrompt } from '../../ragConversation/entryIntentSender';
import {
  canSelectConversationChoice,
  overviewChoiceOptions,
  selectConversationChoice,
} from '../../ragConversation/selectConversationChoice';
import { useRetireReportActionOnUnmount } from './startupCanonicalReportPresentation';
import { overviewWidgetBlocked } from './overviewWidgetBlocked';

/** Keep the existing single-tap generation owner separate from retained body reads. */
export function useOverviewHealthSummaryGeneration({
  current,
  actionsCurrent,
  canPresentAction,
  store,
  session,
  activeId,
  key,
  failed,
  invalidate,
  send,
}: {
  current: () => boolean;
  actionsCurrent?: () => boolean;
  canPresentAction: () => boolean;
  store: ConversationSessions;
  session?: ConversationSession;
  activeId: number;
  key: string;
  failed: { current: string | undefined };
  invalidate: () => void;
  send: AiFeatureServices['sendRagMessage'];
}) {
  const start = useRef<Promise<unknown> | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const canAct = () => current() && actionsCurrent?.() !== false;
  const disabled =
    busy ||
    !current() ||
    !canPresentAction() ||
    !session ||
    !canSelectConversationChoice(store, session, overviewChoiceOptions);
  const create = async () => {
    if (disabled || start.current || !canAct()) return;
    // Keep one in-flight action for this exact mounted session.
    let selectedAction = false;
    const operation = (async () => {
      // This check belongs to the explicit generation action, never to the
      // mounted report body or to returning to it.
      const native = conversationExecutionNative();
      if ((await native?.protectedDataAvailable()) !== true || !canAct())
        return;

      if (
        !selectConversationChoice(
          store,
          'health-summary',
          canAct,
          overviewChoiceOptions,
        )
      )
        return;
      selectedAction = true;
      const selected = store
        .getSnapshot()
        .sessions.find(row => row.id === activeId);
      if (!selected?.entryPrompt || !canAct()) return;
      failed.current = undefined;
      await sendExplicitHealthSummaryQuickPrompt(
        store,
        selected.id,
        selected.entryPrompt,
        send,
        canAct,
      );
      if (
        store.getSnapshot().sessions.find(row => row.id === selected.id)
          ?.error &&
        canAct()
      )
        failed.current = key;
    })();
    start.current = operation;
    setBusy(true);
    try {
      await operation;
    } catch {
      if (canAct()) failed.current = key;
    } finally {
      if (start.current === operation) {
        start.current = undefined;
        setBusy(false);
        if (selectedAction && canAct()) invalidate();
      }
    }
  };
  useRetireReportActionOnUnmount(start);
  const blocked = disabled
    ? overviewWidgetBlocked(store, session, canAct)
    : undefined;
  return { canAct, disabled, blocked, create, busy };
}
