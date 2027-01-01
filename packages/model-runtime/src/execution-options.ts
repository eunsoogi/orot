/** A transient proof held until the final native request-bearing handoff. */
export type NativeRequestHandoffFence = () => Promise<
  { current(): boolean; dispose(): void } | undefined
>;

export interface ConversationInvocation {
  readonly id: string;
  /** A small request beside the turn, such as a template choice. It has no earlier
   * dialogue, and its reply never becomes part of the conversation. */
  readonly aside?: true;
  /** Optional reply fields whose value this turn's validation would always discard.
   * An adapter may leave them out of guided output. */
  readonly unusedReplyFields?: readonly string[];
  /** False once the conversation was closed, stopped or deleted. An adapter must not
   * keep context for this request then. */
  readonly isCurrent?: () => boolean;
}

export interface LiveConversationOwner {
  /** Drop any context kept for a live conversation. Safe to call at any time. */
  readonly releaseConversation?: () => void;
  /** The next answer of this conversation can continue context the adapter holds.
   * Counting tokens may drop that context, so callers avoid a count they can decide without. */
  readonly continuesConversation?: (conversation?: string) => boolean;
}

/** Invocation-local steering; acceptance is not proof the successor applied the input. */
export interface LanguageModelExecutionOptions {
  readonly signal?: AbortSignal;
  readonly nativeHandoffFence?: NativeRequestHandoffFence;
  /** Host context budget for an authenticated in-process counter; never a provider prompt field. */
  readonly analysisContextWindow?: number;
  /** The live Conversation this request belongs to. An adapter may keep that
   * conversation's context ready between turns. Never included in the request or
   * its identity, so a saved run replays the same complete request without it. */
  readonly conversation?: ConversationInvocation;
  /** The only complete replies the caller accepts, such as a review verdict. An
   * adapter may limit guided output to them. Never included in the request. */
  readonly expectedReplies?: readonly string[];
  /** Ordinary conversation reply presentation, not a size or request limit. */
  readonly conversationReply?: true;
  /** The same request was sent before and its reply was cut. An adapter that hands tool
   * results to a waiting native call has already done so and must not do it again. */
  readonly repeated?: true;
  /** The answer after a completed record lookup. An adapter may keep its partial text
   * private and answer from a fresh session. Never part of the request or its identity. */
  readonly lookupAnswer?: true;
  /** Only a buffered runtime consumer may inspect unvalidated schema text.
   * It cannot authorize a result, a tool call or a user-visible preview. */
  readonly privateStructuredDeltas?: true;
  /** Actual provider response processing observed, not dispatch, headers, or local readiness. */
  readonly onResponseStarted?: () => void;
  /** Internal preview ordering only, at the request-bearing adapter handoff. */
  readonly onTransportDispatch?: () => void;
  readonly midTurnSteering?: {
    onReady(control: { submit(id: string, text: string): Promise<void> }): void;
    onEvent(event: {
      readonly id: string;
      readonly status: 'accepted' | 'applied' | 'pending' | 'failed';
    }): Promise<void>;
  };
}
