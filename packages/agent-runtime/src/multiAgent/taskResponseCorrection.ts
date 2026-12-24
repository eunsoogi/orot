import type { LanguageModelResponse, ToolCall } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import { executionLimit } from './executionLimits';
import { observeModelStage } from './modelStageDiagnostics';
import { nativeReportContext } from './nativeReportContext';
import type { ModelCallOutcome } from './modelCall';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import { buildAdmittedStagedFinal, usesStructuredStagedAdmission } from './stagedFinalAdmission';
import { buildTaskRequest } from './requests';
import { adaptStagedConsultedRequest, hasStagedConsultedProof } from './stagedConsultedFinal';
import { fitsSelectedTaskAnalysisContext } from './providerReportOutput';
import { consumeResponderResponse } from './responses';
import {
  canceled,
  completeState,
  operationKey,
  reportProgress,
  reportTaskStreamEvent,
  stop,
} from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { createTaskTextObserver } from './taskTextObserver';
import { isSourceAllowed } from './evidence';
import { reportNativeToolDenial } from './nativeToolAdmissionDiagnostic';

async function runTaskCorrection<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  input: TaskResponderInput,
  instruction: string,
  precedingResponse: Extract<ModelCallOutcome, { status: 'response' }>['response'] | undefined,
  onAnswer: (response: Extract<ModelCallOutcome, { status: 'response' }>['response']) => void,
): Promise<Partial<WorkflowState>> {
  const consulted = hasStagedConsultedProof(input);
  const previous =
    context.options.journalVerifiedModelDecisions || consulted ? undefined : precedingResponse;
  const measured =
    context.options.task.preferStructuredStagedFinal === 'final_and_correction' &&
    input.research?.canRequestEvidence === false &&
    !input.research.candidateTools.length &&
    usesStructuredStagedAdmission(context);
  const correctionRequest = measured
    ? await buildAdmittedStagedFinal(context, state, input, {
        instruction,
        precedingResponse: previous,
      })
    : await buildTaskRequest(
        context.options.provider,
        context.options.task,
        input,
        state.budget,
        instruction,
        previous,
      );
  if (measured && context.signal.aborted) {
    canceled(context);
    return { ...completeState(), modelCalls: state.modelCalls };
  }
  if (correctionRequest.status === 'context_admission_unavailable')
    return { ...finishUnavailableNativeCount(context), modelCalls: state.modelCalls };
  if (correctionRequest.status === 'budget_exceeded') {
    stop(context, 'The model request exceeded the payload limit.', 'budget_exceeded');
    return { ...completeState(), modelCalls: state.modelCalls };
  }
  if (correctionRequest.status === 'unsupported_input') {
    context.outcome = {
      status: 'unavailable',
      reason: 'The selected provider cannot accept this task input.',
      providerErrorCode: 'unsupported_input',
    };
    return { ...completeState(), modelCalls: state.modelCalls };
  }
  if (correctionRequest.status !== 'ready') {
    stop(context, 'The task correction request was invalid.', 'invalid_output');
    return { ...completeState(), modelCalls: state.modelCalls };
  }

  const wire = adaptStagedConsultedRequest(correctionRequest.request, input, true);
  if (!wire) {
    stop(context, 'The task correction request was invalid.', 'invalid_output');
    return { ...completeState(), modelCalls: state.modelCalls };
  }
  if (
    consulted &&
    !nativeReportContext(context.options.provider, context.options.execution) &&
    !(await fitsSelectedTaskAnalysisContext(
      context.options,
      wire,
      state.budget.contextWindowTokens,
    ))
  ) {
    if (context.signal.aborted) canceled(context);
    else stop(context, 'The model request exceeded the payload limit.', 'budget_exceeded');
    return { ...completeState(), modelCalls: state.modelCalls };
  }
  const correctionState: WorkflowState = {
    ...state,
    modelCalls: state.modelCalls + 1,
    pendingOperation: {
      kind: 'model',
      operationKey: operationKey('model', state.modelCalls + 1),
    },
  };
  // Reuse the selected provider and current evidence, then run the same local checks again.
  const keepsDraft = context.options.replyOutputLimit !== undefined;
  const onCorrectionText = createTaskTextObserver(context, input, '', keepsDraft);
  if (onCorrectionText) {
    reportTaskStreamEvent(context, { type: 'started', ...(keepsDraft && { keepsDraft }) });
    reportProgress(context, {
      type: 'model_started',
      phase: 'revised_response',
    });
  }
  const correctionOutcome = await callModelWithEvidenceFreshness(context, wire, onCorrectionText);
  if (!correctionOutcome) {
    return { ...completeState(), modelCalls: correctionState.modelCalls };
  }
  if (correctionOutcome.status !== 'response') {
    return {
      ...finishModelFailure(context, correctionOutcome),
      modelCalls: correctionState.modelCalls,
    };
  }
  onAnswer(correctionOutcome.response);
  return {
    ...(await consumeResponderResponse(
      context,
      correctionState,
      correctionOutcome.response,
      input,
      true,
      true,
    )),
    modelCalls: correctionState.modelCalls,
  };
}

/** A failed preflight does not authorize a model call or imply a measured overage. */
export function finishUnavailableNativeCount<TResult>(context: RuntimeContext<TResult>) {
  if (context.signal.aborted || context.timedOut()) canceled(context);
  else {
    context.outcome = {
      status: 'unavailable',
      reason: 'The native context count could not be verified.',
      providerErrorCode: 'provider_unavailable',
    };
  }
  return completeState();
}

/** A local read whose arguments the adapter refused against the offered schema.
 * Only tools that opted into argument correction are returned. */
export function correctableRejectedCall<TResult>(
  context: RuntimeContext<TResult>,
  outcome: ModelCallOutcome,
): ToolCall | undefined {
  if (outcome.status !== 'unavailable' || outcome.errorCode !== 'malformed_response') return;
  const call = outcome.rejectedToolCall;
  return context.options.tools.some(
    (tool) =>
      tool.id === call?.name &&
      tool.execution === 'local_read_only' &&
      tool.nativeArgumentCorrection !== undefined &&
      isSourceAllowed(context.options.execution.allowedScope, tool.sourceKind),
  )
    ? call
    : undefined;
}

/** Maps local budget and provider failures without exposing request or evidence content. */
export function finishModelFailure<TResult>(
  context: RuntimeContext<TResult>,
  outcome: ModelCallOutcome,
): Partial<WorkflowState> {
  if (outcome.status === 'cancelled') canceled(context, outcome.providerStop);
  else if (outcome.status === 'consent_required') {
    stop(
      context,
      'User approval is required before this payload can be processed.',
      'consent_required',
    );
  } else if (outcome.status === 'budget_exceeded') {
    // Keep the local payload ceiling distinct from provider-side invalid requests and settings errors.
    stop(context, 'The model request exceeded the payload limit.', 'budget_exceeded');
  } else if (outcome.status === 'unavailable') {
    const rejectedLookup = correctableRejectedCall(context, outcome);
    if (rejectedLookup) {
      reportNativeToolDenial(context, 'arguments_rejected');
      stop(context, 'The model requested an invalid or unavailable tool.', 'invalid_output');
      return completeState();
    }
    context.outcome = {
      status: 'unavailable',
      reason: 'The selected model could not complete the request.',
      providerErrorCode: outcome.errorCode,
      ...(outcome.partialStream ? { partialStream: true } : {}),
    };
  }
  return completeState();
}

/** Each pass answers one admitted rejection. The admission, not a call count,
 * bounds the loop: a repeated rejection or answer schedules nothing. */
export async function correctUntilSettled<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  rejected: LanguageModelResponse,
  input: TaskResponderInput,
  result: Partial<WorkflowState>,
): Promise<Partial<WorkflowState>> {
  const correctionInstruction = context.responseCorrectionInstruction;
  const omitRejectedResponse = context.responseCorrectionOmitRejectedResponse;
  context.responseCorrectionInstruction = undefined;
  context.responseCorrectionOmitRejectedResponse = undefined;
  if (!correctionInstruction) return result;
  if (context.signal.aborted) {
    canceled(context);
    return { ...completeState(), modelCalls: state.modelCalls };
  }
  if (state.modelCalls >= executionLimit(state.budget, 'maxModelCalls')) {
    stop(context, 'The model call budget was exhausted.', 'budget_exceeded');
    return { ...completeState(), modelCalls: state.modelCalls };
  }

  if (context.options.replyOutputLimit !== undefined) context.extraReplyRequestUsed = true;
  let answer: LanguageModelResponse | undefined;
  // Mark the attempt, not a network send: nested stages show whether consent
  // blocked dispatch and how much time belonged to the provider or local checks.
  const corrected = await observeModelStage(
    context.options.onModelStage,
    'response_correction',
    () =>
      runTaskCorrection(
        context,
        state,
        input,
        correctionInstruction,
        omitRejectedResponse ? undefined : rejected,
        (response) => {
          answer = response;
        },
      ),
  );
  if (!answer) return corrected;
  const next = { ...state, modelCalls: corrected.modelCalls ?? state.modelCalls + 1 };
  return correctUntilSettled(context, next, answer, input, corrected);
}
