import type { EvidenceReference } from './evidenceContracts';
import type { InitialToolResponseContract } from './initialToolResponseContract';

/** Optional task hooks shared by every task contract, kept beside the main
 * contract so each concern stays in its own module. */
export interface TaskContractBase<TResult> extends InitialToolResponseContract {
  /** App-owned fresh tasks can preserve the raw planner catalog without a second native schema copy. */
  readonly portableResearchPlanner?: true;
  /** Whether the bound top-level citations include every reference the validated result relies on.
   * A miss gets the shared envelope correction once, then fails closed like other citation failures. */
  citationsCoverResult?(value: TResult, citations: readonly EvidenceReference[]): boolean;
}
