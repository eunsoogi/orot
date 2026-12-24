import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import { withCanonicalHealthPromptWitness } from '../../providers/canonicalHealthPromptWitness';
import {
  routedPossibilityTaskVersion,
  usesStagedRoutedPossibility,
} from '../../ragConversation/compactRoutedPossibilityPrompt';
import { withRoutedPossibilityReportTask } from '../../ragConversation/routedPossibilityReportTask';
import type { GroundedRagAnswer } from '../../ragConversation/task';
import {
  routedPossibilityBudget,
  type AnalysisBudgetOption,
} from './routedPossibilityBudget';
import { coldStagedHealthPromptWitness } from './coldStagedHealthPromptWitness';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { ownsCanonicalDocumentPromptEvidence } from './canonicalDocumentPromptEvidence';
import { ownsCanonicalMedicationSensorPromptEvidence } from './canonicalMedicationSensorPromptEvidence';
import { ownsCanonicalHealthPromptEvidence } from './healthContextEvidence';

/** Reconstruct the same recorded task, with a fresh projection witness only for staged profiles. */
export function restoreColdRoutedPossibilityTask(
  options: MultiAgentWorkflowOptions<GroundedRagAnswer>,
  context: JsonValue,
  selected: AnalysisBudgetOption,
  version: NonNullable<ReturnType<typeof routedPossibilityTaskVersion>>,
  registry: LocalEvidenceReferenceRegistry,
) {
  const recoveredStage = usesStagedRoutedPossibility(version)
    ? coldStagedHealthPromptWitness(registry)
    : undefined;
  const budgeted = routedPossibilityBudget(options, context, selected);
  const task = withRoutedPossibilityReportTask(
    budgeted.task,
    { context },
    budgeted.execution.budget,
    version,
    // The cold proof covers only saved batches; later reads get their own stock
    // exact alias witness on this registry without inheriting replay authority.
    recoveredStage
      ? item =>
          recoveredStage.owns(item) ||
          ownsCanonicalHealthPromptEvidence(registry, item)
      : undefined,
    item => ownsCanonicalDocumentPromptEvidence(registry, item),
    item => ownsCanonicalMedicationSensorPromptEvidence(registry, item),
  );
  if (task.taskVersion !== version)
    throw new Error('Unsupported cold analysis budget.');
  return {
    options: {
      ...budgeted,
      task: withCanonicalHealthPromptWitness(task, item =>
        ownsCanonicalHealthPromptEvidence(registry, item),
      ),
    },
    recover: recoveredStage?.recover,
  };
}
