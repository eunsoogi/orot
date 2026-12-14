import { useCallback, useEffect, useRef, useState } from 'react';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { SummaryState } from './OverviewHealthSummaryResult';

export type OverviewSummarySaveRetry = {
  readonly retry: () => void;
  readonly busy: boolean;
  readonly accessDenied?: boolean;
  readonly failed?: boolean;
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
  const [denied, setDenied] = useState<string>();
  const mounted = useRef(true);
  const pending = useRef(false);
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
  const findMessage = useCallback(() => {
    if (turnId === undefined) return;
    const { activeId, sessions } = store.getSnapshot();
    return sessions
      .find(session => session.id === activeId)
      ?.messages.find(
        message => message.retainedTurnId === turnId && message.healthSummary,
      );
  }, [store, turnId]);
  const find = useCallback(
    () => findMessage()?.retryHealthSummary,
    [findMessage],
  );
  const retry = useCallback(() => {
    const run = find();
    if (!run || pending.current || !canAct()) return;
    pending.current = true;
    setBusy(true);
    setDenied(undefined);
    // Check protection only for a new write. Recheck ownership after the probe.
    Promise.resolve()
      .then(() => conversationExecutionNative()?.protectedDataAvailable())
      .catch(() => false)
      .then(available => {
        if (!mounted.current || !canAct() || find() !== run) return null;
        if (available) return run();
        setDenied(turnId);
        return null;
      })
      .catch(() => undefined)
      .finally(() => {
        pending.current = false;
        if (mounted.current) setBusy(false);
      });
  }, [canAct, find, turnId]);
  const message = findMessage();
  return message?.retryHealthSummary
    ? {
        retry,
        busy,
        accessDenied: denied === turnId,
        failed: denied !== turnId && message.healthSummaryRetryFailed === true,
      }
    : undefined;
}
