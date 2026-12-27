/** A transient proof held until the final native request-bearing handoff. */
export type NativeRequestHandoffFence = () => Promise<
  { current(): boolean; dispose(): void } | undefined
>;

/** Invocation-local steering; acceptance is not proof the successor applied the input. */
export interface LanguageModelExecutionOptions {
  readonly signal?: AbortSignal;
  readonly nativeHandoffFence?: NativeRequestHandoffFence;
  /** Host context budget for an authenticated in-process counter; never a provider prompt field. */
  readonly analysisContextWindow?: number;
  /** The most output tokens this reply may produce, blanks included and reasoning
   * excluded. The runtime counts the text it receives. An adapter sends this value as
   * its provider's own limit only when that limit counts the same output, because a
   * limit that also counts reasoning can end a normal reply before its first word. */
  readonly replyOutputLimit?: number;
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
