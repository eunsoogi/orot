import type { TaskResponderInput } from './contracts';
import type { EvidenceReference } from './evidenceContracts';
import type { InitialToolResponseContract } from './initialToolResponseContract';

/** Optional task hooks shared by every task contract, kept beside the main
 * contract so each concern stays in its own module. */
export interface TaskContractBase<TResult> extends InitialToolResponseContract {
  /** Only versioned tasks may separate their already validated history from the current turn. */
  splitConversationTurn?(content: string): { readonly history?: string; readonly turn: string };
  /** App-owned fresh tasks can preserve the raw planner catalog without a second native schema copy. */
  readonly portableResearchPlanner?: true;
  /** Keep the ordinary first/within-budget native path; a checked revised request can stage when its full wire does not fit. */
  readonly stageNativeRevisionOnBudgetOverflow?: true;
  /** Let an overflowing local 4K first required read use the same staged plan. */
  readonly stageNativeInitialReadOnBudgetOverflow?: true;
  /** One checked first required read may reselect after a pre-dispatch provider error. */
  readonly recoverInitialNativeReadError?: true;
  /** Closed task wire already presents each exact citation ID beside its source.
   * Returning undefined retains the normal full schema and citation list. */
  closedPortableResultInstructions?(input: TaskResponderInput): string | undefined;
  /** Opt in to a shorter continuation preamble after a checked local read.
   * The full tool offers, planning limits, schemas and validation stay unchanged. */
  openBoundedSystemPrompt?(input: TaskResponderInput): string | undefined;
  /** Replace only the redundant closed-writer preamble; keep native/JSON schema guidance. */
  closedBoundedSystemPrompt?(input: TaskResponderInput): string | undefined;
  /** Whether the bound top-level citations include every reference the validated result relies on.
   * A miss gets the shared envelope correction once, then fails closed like other citation failures. */
  citationsCoverResult?(value: TResult, citations: readonly EvidenceReference[]): boolean;
}
