import { useRef, useState } from 'react';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { entryIntentSender } from '../../ragConversation/entryIntentSender';
import {
  canSelectConversationChoice,
  selectConversationChoice,
} from '../../ragConversation/selectConversationChoice';
import { useRetireReportActionOnUnmount } from './startupCanonicalReportPresentation';

/** Keep the existing single-tap generation owner separate from retained body reads. */
export function useOverviewHealthSummaryGeneration({
  current,
  actionsCurrent,
  store,
  session,
  activeId,
  key,
  protect,
  failed,
  invalidate,
  send,
}: {
  current: () => boolean;
  actionsCurrent?: () => boolean;
  store: ConversationSessions;
  session?: ConversationSession;
  activeId: number;
  key: string;
  protect: { current: ReturnType<typeof watchSavedReportNativeProtection> };
  failed: { current: string | undefined };
  invalidate: () => void;
  send: AiFeatureServices['sendRagMessage'];
}) {
  const start = useRef<Promise<unknown> | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const canAct = () => current() && actionsCurrent?.() !== false;
  const disabled =
    busy ||
    !canAct() ||
    !protect.current ||
    !session ||
    !canSelectConversationChoice(store, session);
  const create = async () => {
    const native = protect.current;
    if (disabled || start.current || !native || !canAct()) return;
    // Own the synchronous tap before the protected native probe yields.
    const operation = (async () => {
      if (!(await native.confirm()) || !canAct()) return;
      if (!selectConversationChoice(store, 'health-summary', canAct)) return;
      const selected = store
        .getSnapshot()
        .sessions.find(row => row.id === activeId);
      if (!selected?.entryPrompt || !canAct()) return;
      failed.current = undefined;
      await store.sendQuickPrompt(
        selected.id,
        selected.entryPrompt,
        entryIntentSender(store, selected.id, send),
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
        if (canAct()) invalidate();
      }
    }
  };
  useRetireReportActionOnUnmount(start);
  return { canAct, disabled, create, busy };
}
