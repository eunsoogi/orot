import type { ConversationSender } from './conversationSessionTypes';

const ownedReportSenders = new WeakSet<ConversationSender>();
const ownedOverviewVisitSenders = new WeakSet<ConversationSender>();

/** Marks only the existing explicit, app-owned report actions. It permits
 * selected model metadata preparation, never execution or disclosure. */
export function allowReportConversationLease(sender: ConversationSender) {
  ownedReportSenders.add(sender);
  return sender;
}

export function needsReportConversationLease(sender: ConversationSender) {
  return ownedReportSenders.has(sender);
}

/** Marks direct At a Glance Visit Questions requests so failure ownership stays isolated. */
export function markOverviewVisitSender(sender: ConversationSender) {
  ownedOverviewVisitSenders.add(sender);
  return sender;
}

export function isOverviewVisitSender(sender: ConversationSender) {
  return ownedOverviewVisitSenders.has(sender);
}

export function carryReportConversationLease(
  from: ConversationSender,
  to: ConversationSender,
) {
  if (isOverviewVisitSender(from)) markOverviewVisitSender(to);
  return needsReportConversationLease(from)
    ? allowReportConversationLease(to)
    : to;
}
