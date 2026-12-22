import { executionLimit } from './executionLimits';
import { evidenceSearchCapacity } from './evidenceCapacity';
import { availableEvidenceTools } from './initialEvidenceSearch';
import type { JsonObject, LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { toLangChainMessages } from '../langchain/messages';
import { isSourceAllowed } from './evidence';
import { conversationToolDefinitionsForProvider } from './guidedSchema';
import { canonicalJson, utf8ByteLength } from './protocol';
import { canceled, completeState, reportTaskStreamEvent, stop } from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { missingNativeEvidenceKind } from './nativeEvidenceRequirements';
import { reviewInitialToolResponse } from './initialToolResponseReview';
import { canReserveToolModelCall } from './evidenceToolModelBudget';
import { observeUntilAbort } from './operationObservation';
import {
  rejectNativeToolHandoff,
  rejectNativeToolSelection,
} from './nativeToolAdmissionDiagnostic';
import { correctNativeRead } from './nativeReadCorrection';
import { parsedToolInput, selectNativeCall } from './nativeReadSelection';
import { hasToolCallIdentity, toolPromptMessages } from './nativeToolMessages';
import { scopedToolOffers } from './scopedToolOffers';
import { answerDeclaredResultTool } from './declaredResultTools';
export {
  appendNativeToolResultMessage,
  nativeToolMessagesForRequest,
  type NativeToolMessages,
} from './nativeToolMessages';
/** Tool definitions describe capabilities only. No record is read until a model requests it. */
export function withNativeTools<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  requireEvidence = false,
): LanguageModelRequest {
  const { provider, tools: evidence, actions, declaredResultTools } = context.options;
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
  const usable = [...reads.filter((tool) => canReserveToolModelCall(tool, state)), ...mutations];
  // A mandatory lookup never lists a tool that cannot return evidence.
  const offeredTools = requireEvidence ? usable : [...usable, ...declaredResults];
  const required =
    usable.length > 0 &&
    (requiredKind ||
      requireEvidence ||
      (!context.options.task.isEvidenceIndependentResult &&
        state.toolCalls === 0 &&
        state.evidenceReferences.length === 0));
  const available =
    !context.declaredResults?.settled() &&
    offeredTools.length > 0 &&
    state.toolCalls < executionLimit(state.budget, 'maxToolCalls') &&
    state.modelCalls < executionLimit(state.budget, 'maxModelCalls') &&
    evidenceSearchCapacity(state.budget, state.evidenceReferences.length) > 0;
  // Rebuild from this invocation's scope. No previous turn can supply declarations.
  const tools = available
    ? offeredTools
    : request.conversationPrefix && provider.capabilities.toolChoiceNone
      ? [...reads, ...mutations, ...declaredResults]
      : [];
  return {
    ...request,
    messages: toolPromptMessages(
      request,
      context.nativeToolMessages,
      available,
      requiredKind,
      new Set([...reads, ...mutations, ...declaredResults].map((tool) => tool.id)),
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
/** Validates provider calls before entering the existing consent, scope and freshness guarded search node. */
export async function consumeNativeToolCall<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  response: LanguageModelResponse,
  suppressOpening = false,
  originalRequest?: LanguageModelRequest,
  matchesScope?: (input: JsonObject) => boolean,
  /** The adapter already refused these arguments against the offered schema. */
  schemaRejected = false,
): Promise<Partial<WorkflowState> | undefined> {
  if (!response.toolCalls.length) return undefined;
  const requiredKind = missingNativeEvidenceKind(context);
  const reads = availableEvidenceTools(context.options, state);
  // A correction answers for exactly one rejected read, so it never chooses among calls.
  const { call, ambiguous } = matchesScope
    ? { call: response.toolCalls[0], ambiguous: response.toolCalls.length !== 1 }
    : selectNativeCall(response, reads, requiredKind, context.options.declaredResultTools);
  const answered =
    matchesScope || ambiguous
      ? undefined
      : answerDeclaredResultTool(context, state, response, call);
  if (answered) return answered;
  const action = call && context.options.actions?.find((value) => value.id === call.name);
  const tool = call && (reads.find((value) => value.id === call.name) ?? action);
  const input = schemaRejected ? undefined : parsedToolInput(tool, call?.arguments);
  if (
    !context.options.provider.capabilities.toolCalling ||
    response.finishReason !== 'tool_calls' ||
    ambiguous ||
    !call?.id ||
    !tool ||
    (requiredKind !== undefined && (!('sourceKind' in tool) || tool.sourceKind !== requiredKind)) ||
    !input ||
    ('sourceKind' in tool &&
      !isSourceAllowed(context.options.execution.allowedScope, tool.sourceKind))
  ) {
    if (
      !input &&
      call?.id &&
      tool &&
      'sourceKind' in tool &&
      tool.nativeArgumentCorrection &&
      context.options.provider.capabilities.toolCalling &&
      response.finishReason === 'tool_calls' &&
      !ambiguous &&
      (requiredKind === undefined || requiredKind === tool.sourceKind) &&
      isSourceAllowed(context.options.execution.allowedScope, tool.sourceKind)
    ) {
      const correction = await correctNativeRead(
        context,
        state,
        response,
        call,
        tool,
        // Re-evaluate the offer without copying private task messages or the
        // previous handoff into a correction. Auxiliary calls cannot retry.
        originalRequest &&
          (() =>
            withNativeTools({ ...context, nativeToolMessages: [] }, state, { messages: [] }, true)),
        (next, answer, accept) =>
          consumeNativeToolCall(context, next, answer, true, undefined, accept),
      );
      if (correction) return correction;
    }
    return rejectNativeToolSelection(context, response, tool, requiredKind, {
      ambiguous,
      parsed: Boolean(input),
    });
  }
  if (
    state.toolCalls >= executionLimit(state.budget, 'maxToolCalls') ||
    state.modelCalls >= executionLimit(state.budget, 'maxModelCalls') ||
    ('sourceKind' in tool && !canReserveToolModelCall(tool, state)) ||
    evidenceSearchCapacity(state.budget, state.evidenceReferences.length) === 0 ||
    utf8ByteLength(canonicalJson(response)) > executionLimit(state.budget, 'maxPayloadBytes')
  ) {
    stop(context, 'The model tool call exceeded the run budget.', 'budget_exceeded');
    return completeState();
  }
  if (matchesScope && !matchesScope(input)) {
    return rejectNativeToolSelection(context, response, tool, requiredKind, {
      ambiguous,
      parsed: false,
    });
  }
  let modelCalls = state.modelCalls;
  context.nativeToolMessages ??= [];
  if (context.nativeToolMessages.some((message) => hasToolCallIdentity(message, call.id))) {
    return rejectNativeToolHandoff(context, 'identity_reused');
  }
  let assistantMessage: BaseMessage | undefined;
  try {
    // Only validated tool arguments, without provider prose, enter the durable context.
    const verified = context.options.journalVerifiedModelDecisions;
    const content = verified ? '' : response.text;
    const toolCalls = [verified ? { ...call, arguments: input } : call];
    [assistantMessage] = toLangChainMessages([{ role: 'assistant', content, toolCalls }]);
  } catch {
    return rejectNativeToolHandoff(context, 'message_invalid');
  }
  if (!assistantMessage || !AIMessage.isInstance(assistantMessage)) {
    return rejectNativeToolHandoff(context, 'message_invalid');
  }
  // A local terminal selection never previews untrusted provider prose.
  const freshOpening = !suppressOpening && state.toolCalls === 0;
  const firstTool = freshOpening && !context.nativeToolMessages.length;
  if (firstTool && !context.signal.aborted && action?.completion !== 'host_terminal') {
    let initial: string | undefined;
    try {
      initial = context.options.task.initialToolResponse?.(response.text, context.options.request);
    } catch {
      /* fail closed */
    }
    const requiresReview = context.options.task.reviewInitialToolResponse;
    if (initial && requiresReview) {
      const canReview =
        !('sourceKind' in tool) ||
        canReserveToolModelCall(tool, { ...state, modelCalls: state.modelCalls + 1 });
      if (!canReview) initial = undefined;
    }
    if (initial && requiresReview) {
      const review = await reviewInitialToolResponse(context, state, initial);
      modelCalls = review.modelCalls;
      if (context.outcome) return { ...completeState(), modelCalls };
      if (!review.accepted) initial = undefined;
    }
    if (initial && !context.signal.aborted) {
      const opening = { callId: call.id, text: initial };
      const admit = requiresReview && context.onReviewedInitialToolOpening;
      if (admit) {
        // Optional protected local publication must not fall back to an untyped event.
        const publish = Promise.resolve().then(() =>
          context.signal.aborted ? false : admit(opening, context.signal),
        );
        await observeUntilAbort(
          publish.catch(() => false),
          context.signal,
        );
      } else reportTaskStreamEvent(context, { type: 'initial_response', ...opening });
    }
    if (context.signal.aborted) {
      canceled(context);
      return { ...completeState(), modelCalls };
    }
  }
  context.nativeToolMessages.push(assistantMessage);
  context.pendingNativeToolCallId = call.id;
  context.researchInput = input;
  return {
    modelCalls,
    phase: action ? 'local_action' : 'evidence_search',
    selectedToolId: tool.id,
    pendingOperation: undefined,
  };
}
