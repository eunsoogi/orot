/** A transient proof held until the final native request-bearing handoff. */
export type NativeRequestHandoffFence = () => Promise<
  { current(): boolean; dispose(): void } | undefined
>;

export type LanguageModelProgressKind = 'text' | 'reasoning' | 'tool_arguments';

/** Invocation-local steering; acceptance is not proof the successor applied the input. */
export interface LanguageModelExecutionOptions {
  readonly signal?: AbortSignal;
  readonly nativeHandoffFence?: NativeRequestHandoffFence;
  /** Host context budget for an authenticated in-process counter; never a provider prompt field. */
  readonly analysisContextWindow?: number;
  /** Ephemeral observation only. Never included in the request or its identity. */
  readonly watchLookupAnswer?: true;
  /** Ephemeral progress for the lookup-answer watchdog: output the adapter does not
   * yield as an event, such as reasoning, tool arguments or a private snapshot.
   * Keep-alive frames must not call it. Never part of the request or its identity. */
  readonly onProgress?: (kind: LanguageModelProgressKind) => void;
  /** Ends only this request, for the limit of a lookup answer or a report; the run `signal` stays live.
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
