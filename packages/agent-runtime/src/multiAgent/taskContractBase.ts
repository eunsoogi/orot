import type { TaskResponderInput } from './contracts';
import type { EvidenceReference } from './evidenceContracts';
import type { InitialToolResponseContract } from './initialToolResponseContract';

/** Optional task hooks shared by every task contract, kept beside the main
 * contract so each concern stays in its own module. */
export interface TaskContractBase<TResult> extends InitialToolResponseContract {
  /** App-owned fresh tasks can preserve the raw planner catalog without a second native schema copy. */
  readonly portableResearchPlanner?: true;
  /** Closed task wire already presents each exact citation ID beside its source.
   * Returning undefined retains the normal full schema and citation list. */
  closedPortableResultInstructions?(input: TaskResponderInput): string | undefined;
  /** Whether the bound top-level citations include every reference the validated result relies on.
   * A miss gets the shared envelope correction once, then fails closed like other citation failures. */
  citationsCoverResult?(value: TResult, citations: readonly EvidenceReference[]): boolean;
}
