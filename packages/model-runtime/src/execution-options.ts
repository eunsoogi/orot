/** A transient proof held until the final native request-bearing handoff. */
export type NativeRequestHandoffFence = () => Promise<
  { current(): boolean; dispose(): void } | undefined
>;

export type LanguageModelProgressKind = 'text' | 'reasoning' | 'tool_arguments';

export interface ConversationInvocation {
  readonly id: string;
  /** A small request beside the turn, such as a template choice. It has no earlier
   * dialogue, and its reply never becomes part of the conversation. */
  readonly aside?: true;
  /** Optional reply fields whose value this turn's validation would always discard.
   * An adapter may leave them out of guided output. */
  readonly unusedReplyFields?: readonly string[];
}

export interface LiveConversationOwner {
  /** Drop any context kept for a live conversation. Safe to call at any time. */
  readonly releaseConversation?: () => void;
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
  /** Ephemeral observation only. Never included in the request or its identity. */
  readonly watchLookupAnswer?: true;
  /** Ephemeral progress for the lookup-answer watchdog: output the adapter does not
   * yield as an event, such as reasoning, tool arguments or a private snapshot.
   * Keep-alive frames must not call it. Never part of the request or its identity. */
  readonly onProgress?: (kind: LanguageModelProgressKind) => void;
  /** Ends only this request, for the lookup-answer limit; the run `signal` stays live.
   * An adapter that declares `lookupAnswerWatchdog` cancels its active request on it.
   * Kept separate so `signal` identity can still bind a run's native tool results. */
  readonly callSignal?: AbortSignal;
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
