import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
  ToolCall,
} from '@orot/model-runtime';
import type { EvidenceSearchTool } from './evidenceContracts';
import { evidenceSearchCapacity } from './evidenceCapacity';
import { executionLimit } from './executionLimits';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import { reportNativeToolDenial } from './nativeToolAdmissionDiagnostic';
import { canonicalJson, utf8ByteLength } from './protocol';
import {
  canceled,
  completeState,
  reportProgress,
  stop,
  type RuntimeContext,
} from './runtimeContext';
import type { WorkflowState } from './state';
import { finishModelFailure } from './taskResponseCorrection';
import { hasToolCallIdentity } from './nativeToolMessages';

/** One correction per run, or per completed read for an app-owned report. The
 * retry payload is fixed, so asking again without a new read repeats a request. */
function admitsArgumentCorrection<T>(context: RuntimeContext<T>, state: WorkflowState) {
  if (!context.nativeArgumentCorrectionUsed) return true;
  // A restored run knows only that a correction was used, not after which read.
  const reads = (context.nativeArgumentCorrectionReads ??= state.toolCalls);
  return context.options.task.correctUntilUnchanged === true && state.toolCalls > reads;
}

/** A rejected local read is not evidence. Retry with the original user request and
 * a fixed reason, never the rejected payload, provider prose or other actions. */
export async function correctNativeRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  rejected: LanguageModelResponse,
  call: ToolCall,
  tool: EvidenceSearchTool,
  build: (() => LanguageModelRequest) | undefined,
  consume: (
    next: WorkflowState,
    answer: LanguageModelResponse,
    accept: (input: JsonObject) => boolean,
  ) => Promise<Partial<WorkflowState> | undefined>,
): Promise<Partial<WorkflowState> | undefined> {
  if (tool.execution !== 'local_read_only' || context.options.photoInput) return;
  if (
    !build ||
    !admitsArgumentCorrection(context, state) ||
    state.modelCalls + 2 > executionLimit(state.budget, 'maxModelCalls') ||
    state.toolCalls >= executionLimit(state.budget, 'maxToolCalls') ||
    !evidenceSearchCapacity(state.budget, state.evidenceReferences.length) ||
    utf8ByteLength(canonicalJson(rejected)) > executionLimit(state.budget, 'maxPayloadBytes') ||
    context.nativeToolMessages?.some((message) => hasToolCallIdentity(message, call.id))
  )
    return;
  const definition = build().tools?.find((t) => t.name === tool.id);
  if (!definition) return;
  let accept: ReturnType<NonNullable<EvidenceSearchTool['nativeArgumentCorrection']>>;
  try {
    accept = tool.nativeArgumentCorrection?.(call.arguments);
  } catch {
    // A reader that cannot establish the rejected scope cannot authorize a repair.
    return;
  }
  if (!accept) return;
  context.nativeArgumentCorrectionUsed = true;
  context.nativeArgumentCorrectionReads = state.toolCalls;
  reportNativeToolDenial(context, 'arguments_rejected');
  if (context.signal.aborted) {
    canceled(context);
    return completeState();
  }
  const next = { ...state, modelCalls: state.modelCalls + 1 };
  reportProgress(context, { type: 'model_started', phase: 'revised_response' });
  // Start a separate, consent-checked request for the exact selected recipient.
  // Neither the answer schema, prior evidence nor pending steering belongs here.
  const correction = {
    ...context,
    correctingNativeRead: true as const,
    midTurnSteeringBudget: undefined,
  };
  const result = await callModelWithEvidenceFreshness(correction, {
    messages: [
      {
        role: 'system',
        content:
          'Invalid lookup arguments. Correct the single call using its schema. Preserve the requested period, record types and source.' +
          (accept.guidance ? ` ${accept.guidance}` : ''),
      },
      { role: 'user', content: context.options.request },
    ],
    tools: [definition],
    toolChoice: 'required',
  });
  if (correction.outcome) context.outcome = correction.outcome;
  const { modelCalls } = next;
  if (context.signal.aborted) {
    canceled(context);
    return { ...completeState(), modelCalls };
  }
  if (!result) return { ...completeState(), modelCalls };
  if (result.status !== 'response') return { ...finishModelFailure(context, result), modelCalls };
  const replacement = result.response.toolCalls[0];
  if (!replacement || replacement.name !== call.name || replacement.id === call.id) {
    reportNativeToolDenial(
      context,
      !replacement
        ? 'reply_shape'
        : replacement.name !== call.name
          ? 'not_available'
          : 'identity_reused',
    );
    // A complete text reply to the dedicated correction omitted the required
    // read. A partial/failed provider response keeps its distinct failure.
    if (!replacement && result.response.finishReason === 'complete')
      return {
        ...finishModelFailure(context, {
          status: 'unavailable',
          errorCode: 'required_tool_missing',
        }),
        modelCalls,
      };
    stop(context, 'The model did not correct the requested lookup.', 'invalid_output');
    return { ...completeState(), modelCalls };
  }
  // Normal admission, consent and execution still apply. This call cannot itself retry.
  return { ...(await consume(next, result.response, accept)), modelCalls };
}
