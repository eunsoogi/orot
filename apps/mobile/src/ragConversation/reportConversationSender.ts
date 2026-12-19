import type { ConversationSender } from './conversationSessionTypes';

const ownedReportSenders = new WeakSet<ConversationSender>();

/** Marks only the existing explicit, app-owned report actions. It permits
 * selected model metadata preparation, never execution or disclosure. */
export function allowReportConversationLease(sender: ConversationSender) {
  ownedReportSenders.add(sender);
  return sender;
}

export function needsReportConversationLease(sender: ConversationSender) {
  return ownedReportSenders.has(sender);
}

export function carryReportConversationLease(
  from: ConversationSender,
  to: ConversationSender,
) {
  return needsReportConversationLease(from)
    ? allowReportConversationLease(to)
    : to;
}
