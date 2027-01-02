import type { LanguageModelRequest } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import { fitsSelectedTaskAnalysisContext } from './providerReportOutput';
import { nativeToolMessagesForRequest, withNativeTools } from './nativeTools';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { hasMatchedPendingStagedToolCallback } from './stagedToolCallbackDrain';
import { lastCheckedUnchangedCall } from './checkedNativeReadScope';

/** An opt-in report may split an otherwise rejected revised request into the
 * existing scout and final/one allowed read stages. The first, in-budget, or
 * unverified path remains unchanged. Neither source scope nor tool policy is
 * chosen here; the staged calls run in the same journal and validate again. */
export async function shouldStageOverflowingNativeRevision<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  input: TaskResponderInput,
  revised: boolean,
): Promise<boolean> {
  const { options } = context;
  if (
    !options.task.stageNativeRevisionOnBudgetOverflow ||
    !revised ||
    state.phase !== 'revised_response' ||
    state.budget.contextProfile !== 'analysis_8k' ||
    options.task.nativeToolResultMode !== 'evidence_references' ||
    !options.provider.capabilities.toolCalling ||
    options.actions?.length ||
    options.journalVerifiedModelDecisions ||
    !input.research?.canRequestEvidence ||
    !state.toolCalls ||
    context.pendingNativeToolCallId ||
    context.signal.aborted
  )
    return false;
  // A verified staged producer must drain even when no further tools are
  // offered. The staged writer still proves its exact native context fit.
  if (context.finalizeAfterUnchangedRead || lastCheckedUnchangedCall(context.nativeToolMessages))
    return hasMatchedPendingStagedToolCallback(context, state);
  // The graph only appends this adjacent pair after consent, exact tool
  // execution and evidence validation. A missing or empty handoff is not proof.
  const history = nativeToolMessagesForRequest(context.nativeToolMessages);
  const call = history.at(-2);
  const completed = history.at(-1);
  if (
    call?.role !== 'assistant' ||
    call.toolCalls?.length !== 1 ||
    completed?.role !== 'tool' ||
    call.toolCalls[0]?.id !== completed.toolCallId
  )
    return false;
  const result = completed.result;
  if (
    !result ||
    typeof result !== 'object' ||
    Array.isArray(result) ||
    !('contentLocation' in result) ||
    result.contentLocation !== 'current_task_messages' ||
    !('evidenceIds' in result) ||
    !Array.isArray(result.evidenceIds) ||
    !result.evidenceIds.length ||
    new Set(result.evidenceIds).size !== result.evidenceIds.length ||
    !result.evidenceIds.every(
      (id) =>
        typeof id === 'string' &&
        input.evidence.items.filter((item) => item.evidenceId === id).length === 1,
    )
  )
    return false;
  const ordinary = withNativeTools(context, state, request);
  return (
    !!ordinary.tools?.length &&
    !(await fitsSelectedTaskAnalysisContext(options, ordinary, state.budget.contextWindowTokens))
  );
}
