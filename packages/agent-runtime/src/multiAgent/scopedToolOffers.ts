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
  return { reads, mutations };
}

/** Tool definitions describe capabilities only. No record is read until a model requests it. */
export function withNativeTools<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  requireEvidence = false,
  closeReads = false,
): LanguageModelRequest {
  if (
    !context.options.provider.capabilities.toolCalling ||
    (context.options.tools.length === 0 && !context.options.actions?.length)
  )
    return request;
  const requiredKind = missingNativeEvidenceKind(context);
  const { provider } = context.options;
  const { reads, mutations } = scopedToolOffers(context, state, request, requiredKind);
  const offeredTools = [
    ...reads.filter((tool) => canReserveToolModelCall(tool, state)),
    ...mutations,
  ];
  const available =
    !closeReads &&
    !context.finalizeAfterUnchangedRead &&
    offeredTools.length > 0 &&
    state.toolCalls < executionLimit(state.budget, 'maxToolCalls') &&
    state.modelCalls < executionLimit(state.budget, 'maxModelCalls') &&
    evidenceSearchCapacity(state.budget, state.evidenceReferences.length) > 0;
  // Rebuild from this invocation's scope. No previous turn can supply declarations.
  const tools = available
    ? offeredTools
    : request.conversationPrefix && provider.capabilities.toolChoiceNone
      ? [...reads, ...mutations]
      : [];
  return {
    ...request,
    messages: toolPromptMessages(
      request,
      context.nativeToolMessages,
      available,
      requiredKind,
      new Set([...reads, ...mutations].map((tool) => tool.id)),
      context.finalizeAfterUnchangedRead,
    ),
    ...(tools.length
      ? {
          // A factual reply without evidence retries with a mandatory tool; non-factual does not.
          ...(!available
            ? { toolChoice: 'none' as const }
            : requiredKind ||
                requireEvidence ||
                (!context.options.task.isEvidenceIndependentResult &&
                  context.options.task.initialNativeToolMode !== 'auto' &&
                  state.toolCalls === 0 &&
                  state.evidenceReferences.length === 0)
              ? { toolChoice: 'required' as const }
              : {}),
          tools: conversationToolDefinitionsForProvider(tools, provider.capabilities).map(
            (definition) => {
              const descriptions = context.options.task.nativeToolDescriptions;
              const description =
                descriptions && Object.hasOwn(descriptions, definition.name)
                  ? descriptions[definition.name]
                  : undefined;
              return description ? { ...definition, description } : definition;
            },
          ),
        }
      : {}),
  };
}
