/**
 * Contracts for carrying the whole eligible Conversation session into a model
 * request. The app supplies the ports. The workflow decides only whether the
 * route's existing budget needs an app-owned summary of older turns.
 *
 * Privacy boundary: turn text and summaries live in memory and in the app's
 * encrypted checkpoint store only. Nothing here logs, traces or reports them;
 * results carry counts and closed reason codes.
 */

/** One committed, prompt-eligible turn, oldest first. */
export interface ConversationContextTurn {
  readonly id: string;
  readonly createdAt: string;
  readonly question: string;
  readonly answer: string;
  /** Local change detector supplied by the store. Never sent or logged. */
  readonly digest: string;
  /** One bounded part of a longer transcript, not a typed exchange. It counts
   * toward the budget like any turn, but the promise to keep the latest turns
   * verbatim does not apply when parts like this alone exceed the budget. */
  readonly transcriptPart?: true;
}

/** The exact ordered prefix that a summary covers. It holds no user text. */
export interface ConversationPrefixWitness {
  readonly count: number;
  readonly entries: readonly Pick<ConversationContextTurn, 'id' | 'createdAt' | 'digest'>[];
}

/** What the store returns for one session, version and route identity. */
export type ConversationCheckpointRead =
  | { readonly status: 'cancelled' | 'owner_changed' }
  | { readonly status: 'absent' | 'stale'; readonly turns: readonly ConversationContextTurn[] }
  | {
      readonly status: 'current';
      readonly payloadKind: 'local_summary' | 'provider_compaction';
      readonly payload: string;
      readonly prefix: ConversationPrefixWitness;
      /** Every eligible turn after the covered prefix, verbatim and in order. */
      readonly tail: readonly ConversationContextTurn[];
    };

export type ConversationCheckpointPublication =
  'published' | 'cancelled' | 'owner_changed' | 'prefix_changed' | 'invalid';

/** Prompt context handed to the conversation request. */
export interface ConversationPromptContext {
  /** App-owned summary of every turn before `turns`, when one is used. */
  readonly summary?: string;
  /** Verbatim turns, oldest first. */
  readonly turns: readonly ConversationContextTurn[];
}

/** Only eligible turns of this session, and the route's own earlier summary. */
export interface ConversationSummaryInput {
  readonly previousSummary?: string;
  readonly turns: readonly ConversationContextTurn[];
  /**
   * Bounded routes only: tokens the summary text may use beside the latest
   * four turns, in the route's own unit (the shared estimator, or the model's
   * own count on a natively counted route). The request asks for a length that
   * fits it. Never sent as conversation data.
   */
  readonly summaryTokens?: number;
}

/** What the latest four turns leave for a summary on a bounded route. */
export interface ConversationSummaryRoom {
  readonly room: number;
  readonly summaryTokens: number;
}

export type ConversationSummaryOutcome =
  | { readonly status: 'summary'; readonly text: string }
  | { readonly status: 'declined' | 'cancelled' | 'failed' | 'unusable' | 'over_budget' };

/**
 * Ports bound by the caller to one session, version, provider, model and
 * account. `summarize` must use that same route and its per-call authorization.
 */
export interface ConversationContextPorts {
  read(signal: AbortSignal): Promise<ConversationCheckpointRead>;
  /**
   * Every eligible turn of the session, oldest first, without any checkpoint.
   * Used when a current checkpoint's tail no longer holds the latest four
   * turns (a tail turn was deleted), so its summary covers a turn that must
   * now be sent verbatim. Reports `absent` because no checkpoint is applied.
   */
  readSession(
    signal: AbortSignal,
  ): Promise<Exclude<ConversationCheckpointRead, { status: 'current' | 'stale' }>>;
  /** True when the context fits the request budget the route already applies.
   * A route that sizes with its model's own tokenizer (on-device) answers
   * asynchronously, after counting the pieces natively. */
  fits(context: ConversationPromptContext): boolean | Promise<boolean>;
  /**
   * Optional bound on one summary request, for a route whose model has a small
   * window (on-device). When present, a summary covers only the oldest turns
   * whose request fits; later requests extend that checkpoint. Absent means a
   * single request may cover every turn before the latest four.
   */
  fitsSummary?(input: ConversationSummaryInput): boolean | Promise<boolean>;
  /**
   * Bounded routes only, measured before any summary call, complete or
   * partial, under the shared estimator or the model's own count where the
   * route has one. `room` is what the given latest four
   * turns leave in the history budget; below the named minimum no call is
   * made. `summaryTokens` is what the summary text itself may use: the room
   * less the summary's own message cost, within the route's caps.
   */
  summaryRoom?(
    latest: readonly ConversationContextTurn[],
  ): ConversationSummaryRoom | Promise<ConversationSummaryRoom>;
  summarize(
    input: ConversationSummaryInput,
    signal: AbortSignal,
  ): Promise<ConversationSummaryOutcome>;
  publish(
    prefix: ConversationPrefixWitness,
    summary: string,
    signal: AbortSignal,
  ): Promise<ConversationCheckpointPublication>;
}

export type ConversationContextFallbackReason =
  | Exclude<ConversationSummaryOutcome['status'], 'summary'>
  | 'prefix_changed'
  | 'too_short'
  /** A checked summary covered only part of the older turns; the rest are
   * left for the next request and reported as omitted now. */
  | 'catching_up'
  /** The latest four turns leave less than the minimum room for a summary in
   * the history budget, so no summary call is made. */
  | 'no_summary_room';

export type ConversationContextResult =
  | {
      readonly status: 'ready';
      /** `full`: whole session verbatim. `checkpoint`: reused summary. `compacted`: new summary. */
      readonly mode: 'full' | 'checkpoint' | 'compacted';
      readonly context: ConversationPromptContext;
      readonly summaryRequests: 0 | 1;
    }
  | {
      /** Verbatim tail only. Show the existing omission notice when `omittedOlderTurns`. */
      readonly status: 'fallback';
      readonly reason: ConversationContextFallbackReason;
      readonly context: ConversationPromptContext;
      readonly omittedOlderTurns: boolean;
      readonly summaryRequests: 0 | 1;
    }
  | { readonly status: 'unavailable'; readonly reason: 'cancelled' | 'owner_changed' };
