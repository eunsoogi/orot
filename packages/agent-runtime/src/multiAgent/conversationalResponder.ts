import { recoverInitialNativeRead } from './recoverInitialNativeRead';
import { buildOverflowPortableResult } from './overflowPortableResult';
import { compactRequiredEvidenceLookup, prepareEvidenceRetry } from './requiredEvidenceLookup';
import { executionLimit } from './executionLimits';
import type { JsonValue, LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import { isEvidenceIndependentResult } from './evidenceIndependentResult';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import { callLookupAnswer, isLocalLookupAnswer } from './lookupAnswer';
import { withNativeTools } from './nativeTools';
import { reportProgress, stop } from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { decodeTaskResponse } from './taskResponseDecoding';
import { canonicalJson, utf8ByteLength } from './protocol';
import type { createTaskTextObserver } from './taskTextObserver';
import { isRepairableCitationEnvelope, type VerifiedModelReplay } from './verifiedModelReplay';
import { outputExceedsLimit } from './researchResponse';

/** A conversation-capable task gets no blanket evidence exemption. If it attempts a
 * factual empty-evidence result, reserve a search and final answer within the original budget. */
export async function callConversationalResponder<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  input: TaskResponderInput,
  onTaskText: ReturnType<typeof createTaskTextObserver>,
) {
  let requiredEvidence: Promise<boolean> | undefined;
  const checkRequiredEvidence = (response: LanguageModelResponse) => {
    return (requiredEvidence ??= needsRequiredEvidence(context, state, input, response));
  };
  const replay: VerifiedModelReplay | undefined = context.options.journalVerifiedModelDecisions
    ? async (response) => {
        if (await checkRequiredEvidence(response)) {
          const reserved = context.midTurnSteeringBudget?.used ? 1 : 0;
          return state.modelCalls + reserved + 2 <= executionLimit(state.budget, 'maxModelCalls')
            ? 'require_evidence'
            : undefined;
        }
        if (
          context.options.task.correctionInstructionForInvalidEnvelope &&
          !(await outputExceedsLimit(response, executionLimit(state.budget, 'maxPayloadBytes'))) &&
          (await isRepairableCitationEnvelope(response))
        )
          return 'repair_citation_envelope';
      }
    : undefined;
  const offered = withNativeTools(context, state, request);
  const lookup = compactRequiredEvidenceLookup(context, state, offered, input);
  const compact = lookup
    ? undefined
    : await buildOverflowPortableResult(context, state, offered, input);
  if (!lookup && !compact && isLocalLookupAnswer(context, offered))
    return callLookupAnswer(context, state, offered, request, replay);
  const retry =
    !lookup && !compact && !offered.toolChoice && canRequireEvidence(context, state, input)
      ? prepareEvidenceRetry(context, state, request, input)
      : undefined;
  // The decision uses private transport snapshots even when there is no UI observer.
  const observer = retry
    ? Object.assign((event: Parameters<NonNullable<typeof onTaskText>>[0]) => onTaskText?.(event), {
        requiresEvidenceFromStream: context.options.task.requiresEvidenceFromStream,
      })
    : onTaskText;
  const outcome = await callModelWithEvidenceFreshness(
    context,
    lookup ?? compact ?? offered,
    lookup ? undefined : observer,
    lookup ? undefined : replay,
  );
  if (context.midTurnSteeringBudget?.used) state = { ...state, modelCalls: state.modelCalls + 1 };
  // Mandatory lookup retries are separate calls, not additional live-steering reservations.
  context.midTurnSteeringBudget = undefined;
  if (outcome?.status !== 'response') {
    const recovered =
      outcome?.status === 'unavailable' && outcome.errorCode === 'internal_error'
        ? await recoverInitialNativeRead(context, state, request, input, lookup)
        : undefined;
    return { outcome, state, recovered };
  }
  if (lookup && !outcome.response.toolCalls.length)
    return {
      outcome: { status: 'unavailable', errorCode: 'required_tool_missing' } as const,
      state,
    };
  const requireEvidence = outcome.resumeWithRequiredEvidence
    ? canRequireEvidence(context, state, input)
    : await checkRequiredEvidence(outcome.response);
  if (!requireEvidence) return { outcome, state };
  // One call selects a tool and another answers from its result; never raise the caller's budget.
  if (state.modelCalls + 2 > executionLimit(state.budget, 'maxModelCalls'))
    return { outcome, state };
  const nextState = { ...state, modelCalls: state.modelCalls + 1 };
  reportProgress(context, { type: 'model_started', phase: 'revised_response' });
  const requiredOutcome = await callModelWithEvidenceFreshness(
    context,
    retry ?? withNativeTools(context, nextState, request, true),
    // The mandatory tool-selection call has no displayable final answer. Its tokens
    // must not concatenate a second JSON envelope into the first stream observer.
    undefined,
  );
  if (
    requiredOutcome?.status === 'response' &&
    (!requiredOutcome.response.toolCalls.length ||
      (retry &&
        requiredOutcome.response.toolCalls.some(
          (call) => !retry.tools?.some((tool) => tool.name === call.name),
        )))
  ) {
    stop(context, 'The model did not perform the required evidence lookup.', 'invalid_output');
    return { outcome: undefined, state: nextState };
  }
  return { outcome: requiredOutcome, state: nextState };
}

/** Check both the live call and a restored decision against the current scope. */
function canRequireEvidence<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  input: TaskResponderInput,
) {
  return (
    context.options.task.isEvidenceIndependentResult &&
    !input.evidence.items.length &&
    !state.toolCalls &&
    input.research?.canRequestEvidence &&
    context.options.provider.capabilities.toolCalling
  );
}

async function needsRequiredEvidence<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  input: TaskResponderInput,
  response: LanguageModelResponse,
) {
  if (
    response.finishReason !== 'complete' ||
    utf8ByteLength(canonicalJson(response)) > executionLimit(state.budget, 'maxPayloadBytes') ||
    !canRequireEvidence(context, state, input)
  )
    return false;
  const { output } = await decodeTaskResponse<JsonValue>(response);
  return (
    output?.type === 'result' &&
    !isEvidenceIndependentResult(context.options.task, output.value, input)
  );
}
