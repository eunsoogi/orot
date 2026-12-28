import { withRoutedPossibilityAnalysisTask } from './compactRoutedPossibilityPrompt';
import { withRoutedPossibilitySourceBinding } from './routedPossibilitySourceBinding';
import { routedPossibilitySourceBase } from './routedPossibilitySourceVersion';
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
  return previous && report.taskVersion === previous
    ? withRoutedPossibilitySourceBinding({ ...report, taskVersion: version })
    : report;
}
