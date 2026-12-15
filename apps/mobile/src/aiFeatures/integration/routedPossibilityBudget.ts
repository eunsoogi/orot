import type { MultiAgentBudget } from '@orot/agent-runtime';
import { conversationWorkflowContext } from '../../ragConversation/conversationWorkflowContext';
import type { RagConversationRunOptions } from '../../ragConversation/service';
import type { JsonValue } from '@orot/model-runtime';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { requestsRoutedPossibilityReport } from '../../ragConversation/structuredPossibilityReport';

export type AnalysisBudgetOption = Parameters<typeof analysisWorkflowBudget>[0];

/** Use the same app-issued route that selects the report response contract.
 * Consent, scope, existing call limits, and saved report identity stay independent. */
export function routedPossibilityBudget<
  T extends { execution: { budget: MultiAgentBudget }; photoInput?: unknown },
>(
  options: T,
  context: JsonValue | undefined,
  selected?: AnalysisBudgetOption,
): T {
  if (
    !selected ||
    options.photoInput ||
    !requestsRoutedPossibilityReport({ context })
  )
    return options;
  const {
    contextProfile,
    maxOutputTokens,
    contextWindowTokens,
    nativeContextAdmission,
  } = analysisWorkflowBudget(selected);
  return {
    ...options,
    execution: {
      ...options.execution,
      budget: {
        ...options.execution.budget,
        contextProfile,
        maxOutputTokens: Math.min(
          options.execution.budget.maxOutputTokens,
          maxOutputTokens,
        ),
        ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
        ...(nativeContextAdmission === true ? { nativeContextAdmission } : {}),
      },
    },
  };
}

export function withRoutedPossibilityBudget(
  options: RagConversationRunOptions,
  selected?: AnalysisBudgetOption,
): RagConversationRunOptions {
  if (options.entryIntent !== 'possibilities' || !selected) return options;
  const workflow = routedPossibilityBudget(
    options.workflow,
    conversationWorkflowContext(options),
    selected,
  );
  return workflow === options.workflow ? options : { ...options, workflow };
}
