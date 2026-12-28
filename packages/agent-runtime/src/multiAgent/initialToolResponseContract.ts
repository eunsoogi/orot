import type { JsonValue, LanguageModelMessage } from '@orot/model-runtime';

/** Only tasks that supply a read contract can opt into prefix inspection. */
export interface StreamedEvidenceLookup {
  /** A closed result discriminator can require a read before the answer is generated.
   * The runtime still checks the scope and reserves the lookup and final response. */
  requiresEvidenceFromStream?(raw: string): boolean;
  /** Reserve the compact wire for actual interruptions. If ordering was
   * unreadable, use the normal terminal decision and original full retry. */
  readonly fullLookupAfterCompletion?: true;
  /** Optional content for a required first read-only tool choice with no checked evidence. */
  requiredEvidenceLookupMessages?(input: {
    readonly request: string;
    readonly context?: JsonValue;
    /** Only the reads actually offered after scope and budget checks. */
    readonly toolNames?: readonly string[];
  }): readonly LanguageModelMessage[];
  /** Only versioned tasks may separate their already validated history from the current turn.
   * History is a list of blocks in append order: a new turn only adds blocks at its end. */
  splitConversationTurn?(
    content: string,
    original?: LanguageModelMessage,
  ): {
    readonly history?: readonly string[];
    readonly turn: string;
    /** The turn as a message, when the task keeps something about the original on it. */
    readonly turnMessage?: LanguageModelMessage;
  };
}

/** Optional provisional reply policy, separate from grounded final-result validation. */
export interface InitialToolResponseContract extends StreamedEvidenceLookup {
  /** Opt-in bounded lookup-or-finalize in portable report continuations. */
  readonly allowPortableRevisionFinalization?: true;
  /** Optional content-free reply on the first validated native tool selection, never final output. */
  initialToolResponse?(text: string, request?: string): string | undefined;
  /** Review provisional prose with the selected provider before display, within the existing budget.
   * This probabilistic guard is not clinical validation; only non-factual replies are eligible. */
  readonly reviewInitialToolResponse?: boolean;
}
