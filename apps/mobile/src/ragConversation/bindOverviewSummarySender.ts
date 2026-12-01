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
  const bound: Send = (...args) => {
    const [question, history, signal, observer, ...entry] = args;
    // An unadmitted source must leave ordinary and retained sends untouched.
    if (
      observer?.inputOrigin !== 'composer' ||
      !signal ||
      signal.aborted ||
      observer.photoInput
    )
      return send(...args);
    const target = captureOverviewSummary(store, id);
    if (!target) return send(...args);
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
    if (!native || !current()) return send(...args);
    return send(
      question,
      history,
      signal,
      {
        ...observer,
        overviewSummaryReceipt: {
          ...target,
          current,
          confirmProtected: async () =>
            current() &&
            (await native.protectedDataAvailable()) === true &&
            current(),
        },
      },
      ...entry,
    );
  };
  return isWarmConversationSender(send)
    ? allowWarmConversationSender(bound)
    : bound;
}
