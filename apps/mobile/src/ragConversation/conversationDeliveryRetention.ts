import {
  parseConversationMessageDelivery,
  type ConversationMessageDelivery,
} from './conversationMessageDelivery';

/** Display receipts share the protected turn lifetime, never provider history. */
export function createConversationDeliveryRetention() {
  let delivery: ConversationMessageDelivery | undefined;
  return {
    retainDelivery(value: ConversationMessageDelivery) {
      const next = parseConversationMessageDelivery(value);
      if (!next) return;
      // Retain first observations even if an older callback arrives after read.
      delivery = delivery
        ? {
            submittedAt: delivery.submittedAt,
            ...(delivery.acceptedAt || next.acceptedAt
              ? { acceptedAt: delivery.acceptedAt ?? next.acceptedAt }
              : {}),
            ...(delivery.readAt || next.readAt
              ? { readAt: delivery.readAt ?? next.readAt }
              : {}),
          }
        : next;
    },
    deliveryMetadata: () => (delivery ? { delivery } : {}),
  };
}
