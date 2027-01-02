import type { JsonValue } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import type { EvidenceReference } from './evidenceContracts';
import type { InitialToolResponseContract } from './initialToolResponseContract';
import type { StagedConsultedResult } from './stagedConsultedFinal';

/** Optional task hooks shared by every task contract, kept beside the main
 * contract so each concern stays in its own module. */
export interface TaskContractBase<TResult> extends InitialToolResponseContract {
  /** App-owned fresh tasks can preserve the raw planner catalog without a second native schema copy. */
  readonly portableResearchPlanner?: true;
  /** App-owned report generation can use the selected external adapter's default at every stage. */
  readonly providerDefaultReportOutput?: true;
  /** Report continuation may corroborate exact current evidence while adding new evidence. */
  readonly nativeEvidenceProgress?: 'until_unchanged';
  /** An app-owned report may be corrected again while each answer fails for a new
   * reason. A repeated reason or answer is no progress and ends the run. */
  readonly correctUntilUnchanged?: true;
  /** The selected native transport owns an automatic callback even when its
   * initial material is metadata only. Final factual results still need
   * current admitted evidence; this controls tool-choice, not acceptance. */
  readonly initialNativeToolMode?: 'auto' | 'answer-first';
  /** App-owned catalog read identities whose unbound declared results also defer initially. */
  readonly initialReadOnlyDeclaredToolIds?: readonly string[];
  /** A fresh direct answer only offers executable actions, never unbound declared no-ops. */
  readonly initialBoundActionsOnly?: true;
  /** A fresh task may correct an inconsistent independent answer using the shared result-validation recovery. */
  readonly correctsIndependentResultCitations?: true;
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
  /** Only a versioned closed local finalizer may attach its app-owned consulted sources. */
  readonly stagedConsultedResult?: StagedConsultedResult;
  /** When a bound local result failed the task presentation contract, rebuild from its evidence instead of echoing the bad example. */
  omitRejectedResponseForInvalidResult?(reason: string): boolean;
  /** Incomplete coverage normally ends a run that returned no usable result. Opt in to spend the
   * one shared correction first when `validateResult` refuses that reply and evidence exists.
   * Coverage rules for the corrected reply are unchanged. */
  readonly correctsResultOverIncompleteEvidence?: true;
  /** Exact task-owned nested citation IDs may supply an absent envelope mirror.
   * A supplied mirror is still checked verbatim; exhaustive contracts cannot opt in. */
  embeddedResultCitationIds?(
    value: unknown,
    input?: TaskResponderInput,
  ): readonly string[] | undefined;
  /** The live app owner can attest the exact consulted source of a selected
   * request. An absent or empty redundant citation list is not new evidence. */
  appOwnedConsultedCitationIds?(
    value: unknown,
    input: TaskResponderInput,
  ): readonly string[] | undefined;
  /** Whether the bound top-level citations include every reference the validated result relies on.
   * A miss gets the shared envelope correction once, then fails closed like other citation failures. */
  citationsCoverResult?(
    value: TResult,
    citations: readonly EvidenceReference[],
    input?: TaskResponderInput,
  ): boolean;
  /** A typed task may prove a reduced result using only citations bound from the intact response.
   * The subset is independently validated before correction or publication. */
  recoverCorrectedSubset?(
    value: JsonValue,
    input: TaskResponderInput,
    citations: readonly EvidenceReference[],
    reason: string,
  ): { readonly value: JsonValue; readonly citationIds: readonly string[] } | undefined;
  /** Exception for an opted-in port: a nonempty unique subset of exact nested IDs is only a redundant mirror. */
  readonly acceptPartialEmbeddedCitationMirror?: true;
}
