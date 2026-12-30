import type { ConversationToolContext } from './conversationToolContext';
import type { ConversationToolRequest } from './conversationToolOffer';

/** The request fields both the text and the voice utterance observers carry;
 * structural so neither route's observer type is imported here. */
type RequestObserver = ConversationToolContext & {
  /** Set only while a call saves one stored original. */
  readonly liveSaveCurrent?: () => boolean;
};

type SelectedModel = {
  readonly provider: {
    readonly capabilities: { readonly toolCalling?: boolean };
  };
};

/**
 * Describes a Conversation request (typed, a shortcut, a photo or file turn,
 * or a voice utterance the app finalized) for `offerConversationTools`. Only
 * the selected model and the search consent reach the builder. What the
 * request carries decides what a call does, never whether it is listed.
 */
export function describeConversationToolRequest(input: {
  readonly observer?: RequestObserver;
  readonly selected?: SelectedModel;
  readonly searchConsent?: readonly string[];
}): ConversationToolRequest {
  return {
    feature: input.observer?.liveSaveCurrent ? 'voice-call' : 'conversation',
    model: {
      toolCalling: input.selected?.provider.capabilities.toolCalling === true,
      ...(input.observer?.liveSaveCurrent && { speechOnly: true as const }),
    },
    searchConsent: input.searchConsent ?? [],
  };
}
