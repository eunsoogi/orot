import type { ToolCall, ToolCallResult, ToolDefinition } from './contracts';

/**
 * One step of a photo or file turn that can call tools.
 *
 * `continue` takes only tool results. It has no media parameter, so a
 * continuation cannot carry the original photo or file again: the adapter
 * must keep the turn on the recipient's side (for example a response it may
 * continue by reference). An adapter that would have to resend the original
 * to continue cannot offer this contract (#3970).
 */
export type MediaToolTurnStep =
  | { readonly kind: 'answer'; readonly text: string }
  | {
      readonly kind: 'tool_calls';
      readonly calls: readonly ToolCall[];
      continue(
        results: readonly ToolCallResult[],
        options: MediaToolTurnContinuation,
      ): Promise<MediaToolTurnStep | null>;
    };

export interface MediaToolTurnContinuation {
  readonly signal: AbortSignal;
  /** Owner, selection, consent and model fence, sampled up to the native start. */
  readonly isCurrent: () => boolean;
  /** The final step: the model answers from what it has and lists no tool. */
  readonly withoutTools?: true;
}

/**
 * Optional capability of a photo or file port. `start` sends the original
 * exactly once, with the same request fields as the port's plain `send`, plus
 * the offered tools. It resolves `null` after any failure or cancellation.
 */
export interface MediaToolTurnPort<Request> {
  start(
    request: Request & { readonly tools: readonly ToolDefinition[] },
  ): Promise<MediaToolTurnStep | null>;
}
