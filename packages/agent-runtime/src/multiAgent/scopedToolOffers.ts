import { executionLimit } from './executionLimits';
import { evidenceSearchCapacity } from './evidenceCapacity';
import { canReserveToolModelCall } from './evidenceToolModelBudget';
import { missingNativeEvidenceKind } from './nativeEvidenceRequirements';
import { conversationToolDefinitionsForProvider } from './guidedSchema';
import { toolPromptMessages } from './nativeToolMessages';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { availableEvidenceTools } from './initialEvidenceSearch';
import { evidenceToolInScope } from './researchAvailability';
import { validLocalActions } from './actionContracts';
import { permitsOwnedConsultedTool } from './ownedInitialConsultedRead';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/** Declarations this invocation may still show. An ordered request checks scope
 * and action validity here, independently of any remaining budget. */
export function scopedToolOffers<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  requiredKind: string | undefined,
) {
  const { execution, actions, confirmTerminalLocalAction } = context.options;
  const ordered = request.conversationPrefix !== undefined;
  const reads = availableEvidenceTools(context.options, state).filter(
    (tool) =>
      permitsOwnedConsultedTool(context, tool) &&
      (!requiredKind || tool.sourceKind === requiredKind) &&
      (!ordered || evidenceToolInScope(execution.allowedScope, tool)),
  );
  const mutations =
    requiredKind ||
    (ordered && !validLocalActions(actions, execution.allowedScope, confirmTerminalLocalAction))
      ? []
      : (actions ?? []);
  // A declared result is no evidence, so it cannot answer a required lookup.
  const declaredResults = requiredKind ? [] : (context.options.declaredResultTools ?? []);
  return { reads, mutations, declaredResults };
}

/** The names of the listed tools that can run now, in list order. A tool that
 * answers a declared result, or a read outside the scope, is not one of them. */
export function usableToolNames<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
): string[] {
  const { reads, mutations } = scopedToolOffers(context, state, { messages: [] }, undefined);
  const { allowedScope } = context.options.execution;
  return [
    ...reads.filter(
      (tool) => canReserveToolModelCall(tool, state) && evidenceToolInScope(allowedScope, tool),
    ),
    ...mutations,
  ].map(({ id }) => id);
}

/** Preserve a caller-supplied declaration order when bound tools and declared
 * results are interleaved from a shared catalog. */
function orderTools<T extends { readonly id: string }>(
  items: readonly T[],
  order: readonly string[] | undefined,
): readonly T[] {
  if (!order?.length || items.length < 2) return items;
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...items].sort(
    (a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length),
  );
}

/** A fresh direct answer defers optional reads, not the available catalog or
 * their later required-evidence retry. Existing actions remain eligible. */
export function isInitialAnswerFirst<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  requireEvidence = false,
): boolean {
  return (
    context.options.task.initialNativeToolMode === 'answer-first' &&
    context.options.provider.capabilities.toolCalling &&
    !!context.options.task.isEvidenceIndependentResult &&
    !context.options.initialSearch &&
    !requireEvidence &&
    !missingNativeEvidenceKind(context) &&
    state.toolCalls === 0 &&
    !state.evidenceReferences.length &&
    !context.currentEvidence.items.length &&
    !context.currentEvidence.coverage.length &&
    !context.currentEvidence.conflicts.length &&
    !context.nativeToolMessages?.length &&
    !context.pendingNativeToolCallId
  );
}

/** Tool definitions describe capabilities only. No record is read until a model requests it. */
export function withNativeTools<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  requireEvidence = false,
  closeReads = false,
): LanguageModelRequest {
  const { provider, tools: evidence, actions, declaredResultTools, toolOrder } = context.options;
  if (
    !provider.capabilities.toolCalling ||
    !(evidence.length || actions?.length || declaredResultTools?.length)
  )
    return request;
  const requiredKind = missingNativeEvidenceKind(context);
  const { reads, mutations, declaredResults } = scopedToolOffers(
    context,
    state,
    request,
    requiredKind,
  );
  const answerFirst = isInitialAnswerFirst(context, state, requireEvidence);
  const offeredReads = answerFirst ? [] : reads;
  const offeredDeclaredResults = answerFirst
    ? context.options.task.initialBoundActionsOnly
      ? []
      : declaredResults.filter(
          ({ id }) => !context.options.task.initialReadOnlyDeclaredToolIds?.includes(id),
        )
    : declaredResults;
  const usable = [
    ...offeredReads.filter((tool) => canReserveToolModelCall(tool, state)),
    ...mutations,
  ];
  // A mandatory lookup never lists a tool that cannot return evidence.
  const offeredTools = requireEvidence
    ? orderTools(usable, toolOrder)
    : orderTools([...usable, ...offeredDeclaredResults], toolOrder);
  const required =
    usable.length > 0 &&
    (requiredKind ||
      requireEvidence ||
      (!context.options.task.isEvidenceIndependentResult &&
        context.options.task.initialNativeToolMode !== 'auto' &&
        state.toolCalls === 0 &&
        state.evidenceReferences.length === 0));
  const available =
    !closeReads &&
    !context.finalizeAfterUnchangedRead &&
    !context.finalizeForConversationSize &&
    !context.declaredResults?.settled() &&
    offeredTools.length > 0 &&
    state.toolCalls < executionLimit(state.budget, 'maxToolCalls') &&
    state.modelCalls < executionLimit(state.budget, 'maxModelCalls') &&
    evidenceSearchCapacity(state.budget, state.evidenceReferences.length) > 0;
  // Rebuild from this invocation's scope. No previous turn can supply declarations.
  const tools = available
    ? offeredTools
    : !context.finalizeForConversationSize &&
        request.conversationPrefix &&
        provider.capabilities.toolChoiceNone
      ? orderTools([...offeredReads, ...mutations, ...offeredDeclaredResults], toolOrder)
      : [];
  return {
    ...request,
    messages: toolPromptMessages(
      request,
      context.nativeToolMessages,
      available,
      requiredKind,
      new Set([...offeredReads, ...mutations, ...offeredDeclaredResults].map((tool) => tool.id)),
      context.finalizeAfterUnchangedRead,
      context.finalizeForConversationSize,
      answerFirst,
    ),
    ...(tools.length
      ? {
          // A factual reply without evidence retries with a mandatory tool; non-factual does not.
          ...(!available
            ? { toolChoice: 'none' as const }
            : required
              ? { toolChoice: 'required' as const }
              : {}),
          tools: conversationToolDefinitionsForProvider(tools, provider.capabilities),
        }
      : {}),
  };
}
