import { withRoutedPossibilityAnalysisTask } from './compactRoutedPossibilityPrompt';
import { withRoutedPossibilitySourceBinding } from './routedPossibilitySourceBinding';
import { routedPossibilitySourceBase } from './routedPossibilitySourceVersion';
import { conversationToolIds } from '../conversationTools/conversationToolDeclarations';
import { requestsLiteratureExplanation } from './literatureIntent';
import { requestsExplicitWebSearch } from './publicSearchFallback';
import type {
  EvidenceItem,
  MultiAgentBudget,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import type { RoutedPossibilityTaskVersion } from './routedPossibilityVersions';

type Witness = (item: EvidenceItem) => boolean;

/** Cold and fresh runs share the recorded source wire; the planner is unchanged. */
export function withRoutedPossibilityReportTask<T>(
  task: TaskResponderContract<T>,
  input: Pick<TaskResponderInput, 'context'>,
  budget: MultiAgentBudget,
  version: RoutedPossibilityTaskVersion,
  ownsHealth?: Witness,
  ownsDocument?: Witness,
  ownsMedication?: Witness,
  resolveHealth?: LocalEvidenceIdentityResolver,
  question?: string,
) {
  const previous = routedPossibilitySourceBase(version);
  const report = withRoutedPossibilityAnalysisTask(
    task,
    input,
    budget,
    previous ?? version,
    ownsHealth,
    ownsDocument,
    ownsMedication,
    resolveHealth,
  );
  const bound =
    previous && report.taskVersion === previous
      ? withRoutedPossibilitySourceBinding({ ...report, taskVersion: version })
      : report;
  // Wire optional external fallback (excluding explicit literature/web requests
  // and preserving external-medical-literature's unknown-error boundary) and
  // single-turn unoffered-tool recovery identically across all model locations.
  const optionalExternal =
    !question ||
    (!requestsLiteratureExplanation(question) &&
      !requestsExplicitWebSearch(question));
  return {
    ...bound,
    allowUnofferedToolRecovery: true,
    allowOptionalExternalFallback: optionalExternal
      ? (toolId: string) => toolId !== conversationToolIds.literature
      : false,
  };
}
