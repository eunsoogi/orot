import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import { withCanonicalHealthPromptWitness } from '../../providers/canonicalHealthPromptWitness';
import {
  routedPossibilityTaskVersion,
  usesStagedRoutedPossibility,
} from '../../ragConversation/compactRoutedPossibilityPrompt';
import { withRoutedPossibilityReportTask } from '../../ragConversation/routedPossibilityReportTask';
import { withOptionalEvidenceRecovery } from '../../ragConversation/optionalEvidenceRecovery';
import { restoreConversationRequestBudget } from './restoreConversationRequestBudget';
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
function restoreRoutedTask(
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

/** Every continued turn gets its recorded budget and the live recovery rules,
 * whether or not its report used a routed profile. */
export function restoreColdPossibilityOptions(
  options: MultiAgentWorkflowOptions<GroundedRagAnswer>,
  turn: { readonly request: string; readonly context: JsonValue },
  saved: {
    readonly exactInput: string;
    readonly option: AnalysisBudgetOption;
    readonly routedAnalysis?: Parameters<typeof restoreRoutedTask>[3];
    readonly registry: LocalEvidenceReferenceRegistry;
  },
) {
  const { option, routedAnalysis, registry } = saved;
  const restored = routedAnalysis
    ? restoreRoutedTask(options, turn.context, option, routedAnalysis, registry)
    : {
        options: restoreConversationRequestBudget(
          options,
          saved.exactInput,
          option,
        ),
        recover: undefined,
      };
  return {
    options: {
      ...restored.options,
      task: withOptionalEvidenceRecovery(restored.options.task, turn),
    },
    recover: restored.recover,
  };
}
