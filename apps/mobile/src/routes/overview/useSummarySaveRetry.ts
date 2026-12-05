import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { SummaryState } from './OverviewHealthSummaryResult';

export type OverviewSummarySaveRetry = {
  readonly retry: () => void;
  readonly busy: boolean;
};

/** Offer the same save retry Conversation shows for the newest unsaved
 * Summary. The retry closure lives only on the in-memory turn that generated
 * the Summary; after an app restart there is none, so no retry is offered.
 * A successful retry updates that turn's save status, which changes the
 * selection key and makes the card read the now saved Summary. A failed retry
 * leaves the unsaved state in place. */
export function useSummarySaveRetry(
  store: ConversationSessions,
  state: SummaryState,
  latest: {
    readonly current: { readonly key: string; candidate?: { id: string } };
  },
  canAct: () => boolean,
): OverviewSummarySaveRetry | undefined {
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const turnId =
    state.status === 'unsaved' && state.key === latest.current.key
      ? latest.current.candidate?.id
      : undefined;
  const find = useCallback(() => {
    if (turnId === undefined) return;
    const { activeId, sessions } = store.getSnapshot();
    return sessions
      .find(session => session.id === activeId)
      ?.messages.find(
        message => message.retainedTurnId === turnId && message.healthSummary,
      )?.retryHealthSummary;
  }, [store, turnId]);
  const retry = useCallback(() => {
    const run = find();
    if (!run || busy || !canAct()) return;
    setBusy(true);
    run()
      .catch(() => undefined)
      .finally(() => {
        if (mounted.current) setBusy(false);
      });
  }, [busy, canAct, find]);
  return find() ? { retry, busy } : undefined;
}
