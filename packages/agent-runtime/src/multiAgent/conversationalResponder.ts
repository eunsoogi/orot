import { recoverInitialNativeRead } from './recoverInitialNativeRead';
import { buildOverflowPortableResult } from './overflowPortableResult';
import { compactRequiredEvidenceLookup, prepareEvidenceRetry } from './requiredEvidenceLookup';
import { executionLimit } from './executionLimits';
import type { JsonValue, LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import { isEvidenceIndependentResult } from './evidenceIndependentResult';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import { callLookupAnswer, isLookupAnswer } from './lookupAnswer';
import { withNativeTools } from './nativeTools';
import { retryStalledReport } from './reportReplyRetry';
import { fitOverflowingNativeReads } from './fitOverflowingNativeReads';
import { reportProgress, stop } from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { decodeTaskResponse } from './taskResponseDecoding';
import { canonicalJson, utf8ByteLength } from './protocol';
import { createTaskTextObserver } from './taskTextObserver';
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
          if (state.modelCalls + reserved + 2 > executionLimit(state.budget, 'maxModelCalls'))
            return;
          return context.options.task.fullLookupAfterCompletion
            ? 'require_full_lookup'
            : 'require_evidence';
        }
        if (
          context.options.task.correctionInstructionForInvalidEnvelope &&
          !(await outputExceedsLimit(response, executionLimit(state.budget, 'maxPayloadBytes'))) &&
          (await isRepairableCitationEnvelope(response))
        )
          return 'repair_citation_envelope';
      }
    : undefined;
  const offered = await fitOverflowingNativeReads(
    context,
    state,
    request,
    withNativeTools(context, state, request),
  );
  const lookup = compactRequiredEvidenceLookup(context, state, offered, input);
  const compact = lookup
    ? undefined
    : await buildOverflowPortableResult(context, state, offered, input);
  if (!lookup && !compact && isLookupAnswer(context, offered))
    return callLookupAnswer(context, state, offered, request, replay, {
      current: onTaskText,
      next: () => createTaskTextObserver(context, input),
    });
  const retry =
    !lookup && !compact && !offered.toolChoice && canRequireEvidence(context, state, input)
      ? prepareEvidenceRetry(context, state, request, input)
      : undefined;
  // The decision uses private transport snapshots even when there is no UI observer.
  const observer = retry
    ? Object.assign((event: Parameters<NonNullable<typeof onTaskText>>[0]) => onTaskText?.(event), {
        // Preserve the existing, content-free layout projection for normal replies.
        ...onTaskText,
        requiresEvidenceFromStream(raw: string, wire: LanguageModelRequest) {
          // Steering can consume a reserved slot and external offers can narrow
          // after planning. Never interrupt for a read we can no longer make.
          return (
            !context.midTurnSteeringBudget?.used &&
            !!wire.tools?.some(({ name }) => retry.tools?.some((tool) => tool.name === name)) &&
            context.options.task.requiresEvidenceFromStream!(raw)
          );
        },
      })
    : onTaskText;
  let outcome = await callModelWithEvidenceFreshness(
    context,
    lookup ?? compact ?? offered,
    lookup ? undefined : observer,
    lookup ? undefined : replay,
  );
  if (context.midTurnSteeringBudget?.used) state = { ...state, modelCalls: state.modelCalls + 1 };
  // Mandatory lookup retries are separate calls, not additional live-steering reservations.
  context.midTurnSteeringBudget = undefined;
  if (!lookup)
    ({ outcome, state } = await retryStalledReport(
      context,
      state,
      outcome,
      // The base messages already carry every checked read of this run.
      context.nativeToolMessages?.length ? request : offered,
      () => createTaskTextObserver(context, input),
      replay,
    ));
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
  // A terminal fallback must reproduce the full request on replay. Previous
  // versions also used their compact lookup after a completed generation.
  const interrupted = outcome.resumeWithRequiredEvidence === true;
  const useCompact = interrupted || !context.options.task.fullLookupAfterCompletion;
  const requiredOutcome = await callModelWithEvidenceFreshness(
    context,
    (useCompact && retry) || withNativeTools(context, nextState, request, true),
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
