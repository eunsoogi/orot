import { captureOverviewSummary } from '../conversationTools/overviewSummaryReceipt';
import { bindLocalEncounterProtection } from '../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from './conversationExecutionNative';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSessions } from './conversationSessions';
import {
  allowWarmConversationSender,
  isWarmConversationSender,
} from './warmConversationSender';

type Send = ConversationScreenProps['onSend'];

/** Only the actual human composer request can acquire the mounted source. */
export function bindOverviewSummarySender(
  store: ConversationSessions,
  id: number,
  send: Send,
): Send {
  const bound: Send = (question, history, signal, observer, entry) => {
    if (
      observer?.inputOrigin !== 'composer' ||
      !signal ||
      signal.aborted ||
      observer.photoInput
    )
      return send(question, history, signal, observer, entry);
    const target = captureOverviewSummary(store, id);
    if (!target) return send(question, history, signal, observer, entry);
    const native = bindLocalEncounterProtection(conversationExecutionNative());
    const current = () => {
      const lease = store.savedReportLease(id);
      return (
        !signal.aborted &&
        store.ownsActiveSession(id) &&
        lease?.id === target.lease.id &&
        lease.version === target.lease.version &&
        target.current()
      );
    };
    return send(
      question,
      history,
      signal,
      native && current()
        ? {
            ...observer,
            overviewSummaryReceipt: {
              ...target,
              current,
              confirmProtected: async () =>
                current() &&
                (await native.protectedDataAvailable()) === true &&
                current(),
            },
          }
        : observer,
      entry,
    );
  };
  return isWarmConversationSender(send)
    ? allowWarmConversationSender(bound)
    : bound;
}
