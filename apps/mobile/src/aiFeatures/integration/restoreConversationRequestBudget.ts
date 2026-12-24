import {
  routedPossibilityBudget,
  type AnalysisBudgetOption,
} from './routedPossibilityBudget';
import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { conversationReplyLimit } from '../../ragConversation/conversationReplyLimit';
import { continuationInput } from '../../storage/conversationWorkflowContinuationIdentity';

/** Older protected invocations predate optional aggregate request/evidence limits.
 * Only select that exact historical shape, never relax the final identity check
 * or restore arbitrary limits from persisted/untrusted text. */
export function restoreConversationRequestBudget<T>(
  original: MultiAgentWorkflowOptions<T>,
  exactInput: string,
  analysisOption?: AnalysisBudgetOption,
): MultiAgentWorkflowOptions<T> {
  // A continued answer keeps the output limit it started with. The limit is not part
  // of the saved identity, so an answer saved before it existed still continues.
  const options = {
    ...original,
    replyOutputLimit: conversationReplyLimit(
      original.context,
      analysisOption?.contextWindowTokens,
    ),
  };
  if (continuationInput(options) === exactInput) return options;
  const analysis = routedPossibilityBudget(
    options,
    options.context,
    analysisOption,
  );
  if (analysis !== options && continuationInput(analysis) === exactInput)
    return analysis;
  // Try only budgets this app shipped. Never copy a budget from persisted text.
  const withoutEvidenceOptOut = { ...options.execution.budget };
  delete withoutEvidenceOptOut.maxAccumulatedEvidenceItems;
  const candidates = [withoutEvidenceOptOut];
  if (['9', '10', '11'].includes(options.task.taskVersion)) {
    for (const budget of [options.execution.budget, withoutEvidenceOptOut]) {
      const historical = { ...budget };
      delete historical.maxModelRequestBytes;
      candidates.push(historical);
    }
  }
  for (const budget of candidates) {
    const historical = {
      ...options,
      execution: { ...options.execution, budget },
    };
    if (continuationInput(historical) === exactInput) return historical;
  }
  return options;
}
