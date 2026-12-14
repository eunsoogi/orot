import { executionLimit } from './executionLimits';
import { steeringFinalBoundary } from './steeringFinalBoundary';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import type { ModelCallOutcome } from './modelCall';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import { observeModelStage } from './modelStageDiagnostics';
import { buildTaskRequest } from './requests';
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
import { consumeNativeToolCall } from './nativeTools';
import { callConversationalResponder } from './conversationalResponder';
import { prepareRevisionFinalization, isReadyToFinalize } from './revisionFinalization';
import { createTaskTextObserver } from './taskTextObserver';
import { callPartitionedTaskResponse, finalResultInputs } from './partitionedTaskResponse';

/** Applies task validation and, when explicitly requested, one bounded correction call. */
export async function consumeTaskModelResponse<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  input: TaskResponderInput,
  revised: boolean,
): Promise<Partial<WorkflowState>> {
  context.responseCorrectionInstruction = undefined;
  const groups = finalResultInputs(context, input);
  if (groups) {
    const result = await callPartitionedTaskResponse(context, state, input, groups);
    const finalState = { ...state, modelCalls: result.modelCalls };
    return {
      ...(result.response
        ? await consumeResponderResponse(context, finalState, result.response, input, revised, true)
        : result.failure
          ? finishModelFailure(context, result.failure)
          : completeState()),
      modelCalls: result.modelCalls,
    };
  }
  const staged = await prepareRevisionFinalization(context, state, request, input);
  if (staged) {
    if (!staged.outcome) return completeState();
    if (staged.outcome.status !== 'response') return finishModelFailure(context, staged.outcome);
    if (staged.outcome.response.toolCalls.length)
      return (
        (await consumeNativeToolCall(context, state, staged.outcome.response, true)) ??
        completeState()
      );
    if (!(await isReadyToFinalize(staged.outcome.response, state))) {
      stop(context, 'The finalization decision was invalid.', 'invalid_output');
      return completeState();
    }
    const finalized = { ...state, modelCalls: state.modelCalls + 1 };
    if ('groups' in staged && staged.groups && staged.mergeValues) {
      const result = await callPartitionedTaskResponse(
        context,
        finalized,
        input,
        staged.groups,
        staged.mergeValues,
      );
      const finalState = { ...finalized, modelCalls: result.modelCalls };
      return {
        ...(result.response
          ? await consumeResponderResponse(
              context,
              finalState,
              result.response,
              staged.finalInput,
              revised,
              true,
            )
          : result.failure
            ? finishModelFailure(context, result.failure)
            : completeState()),
        modelCalls: result.modelCalls,
      };
    }
    if (!staged.final) return completeState();
    const observe = createTaskTextObserver(context, staged.finalInput);
    if (observe) reportTaskStreamEvent(context, { type: 'started' });
    const answer = await callModelWithEvidenceFreshness(context, staged.final, observe);
    const result = await consumeInitialOutcome(
      context,
      finalized,
      answer,
      staged.finalInput,
      revised,
      false,
    );
    return { ...result, modelCalls: Math.max(finalized.modelCalls, result.modelCalls ?? 0) };
  }
  const onTaskText = createTaskTextObserver(context, input);
  if (onTaskText) {
    reportTaskStreamEvent(context, { type: 'started' });
  }
  // Reserve at most one server continuation from the original graph budget.
  const liveBudget = {
    available: state.modelCalls < executionLimit(state.budget, 'maxModelCalls'),
    used: false,
  };
  context.midTurnSteeringBudget = liveBudget;
  let response: Awaited<ReturnType<typeof callConversationalResponder<TResult>>>;
  try {
    response = await callConversationalResponder(context, state, request, input, onTaskText);
  } finally {
    context.midTurnSteeringBudget = undefined;
  }

  // Count the bounded mandatory-search retry in the same checkpoint as ordinary calls.
  const result = await consumeInitialOutcome(
    context,
    response.state,
    response.outcome,
    input,
    revised,
  );
  return steeringFinalBoundary(context, response.state, {
    ...result,
    modelCalls: Math.max(response.state.modelCalls, result.modelCalls ?? 0),
  });
}

/** Common final validation and one-shot task correction, after any mandatory lookup handoff. */
async function consumeInitialOutcome<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  outcome: ModelCallOutcome | undefined,
  input: TaskResponderInput,
  revised: boolean,
  allowNativeTool = true,
): Promise<Partial<WorkflowState>> {
  if (!outcome) return completeState();
  if (outcome.status !== 'response') return finishModelFailure(context, outcome);
  if (allowNativeTool) {
    const toolCall = await consumeNativeToolCall(context, state, outcome.response);
    if (toolCall) return toolCall;
  }
  const result = await consumeResponderResponse(context, state, outcome.response, input, revised);
  const correctionInstruction = context.responseCorrectionInstruction;
  context.responseCorrectionInstruction = undefined;
  if (!correctionInstruction) return result;
  if (context.signal.aborted) {
    canceled(context);
    return { ...completeState(), modelCalls: state.modelCalls };
  }
  if (state.modelCalls >= executionLimit(state.budget, 'maxModelCalls')) {
    stop(context, 'The model call budget was exhausted.', 'budget_exceeded');
    return { ...completeState(), modelCalls: state.modelCalls };
  }

  // Mark the attempt, not a network send: nested stages show whether consent
  // blocked dispatch and how much time belonged to the provider or local checks.
  return observeModelStage(context.options.onModelStage, 'response_correction', () =>
    runTaskCorrection(context, state, input, correctionInstruction, outcome.response),
  );
}

async function runTaskCorrection<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  input: TaskResponderInput,
  instruction: string,
  precedingResponse: Extract<ModelCallOutcome, { status: 'response' }>['response'],
): Promise<Partial<WorkflowState>> {
  const correctionRequest = await buildTaskRequest(
    context.options.provider,
    context.options.task,
    input,
    state.budget,
    instruction,
    context.options.journalVerifiedModelDecisions ? undefined : precedingResponse,
  );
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

  const correctionState: WorkflowState = {
    ...state,
    modelCalls: state.modelCalls + 1,
    pendingOperation: {
      kind: 'model',
      operationKey: operationKey('model', state.modelCalls + 1),
    },
  };
  // Reuse the selected provider and current evidence, then run the same local checks again.
  const onCorrectionText = createTaskTextObserver(context, input);
  if (onCorrectionText) {
    reportTaskStreamEvent(context, { type: 'started' });
    reportProgress(context, {
      type: 'model_started',
      phase: 'revised_response',
    });
  }
  const correctionOutcome = await callModelWithEvidenceFreshness(
    context,
    correctionRequest.request,
    onCorrectionText,
  );
  if (!correctionOutcome) {
    return { ...completeState(), modelCalls: correctionState.modelCalls };
  }
  if (correctionOutcome.status !== 'response') {
    return {
      ...finishModelFailure(context, correctionOutcome),
      modelCalls: correctionState.modelCalls,
    };
  }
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
    context.outcome = {
      status: 'unavailable',
      reason: 'The selected model could not complete the request.',
      providerErrorCode: outcome.errorCode,
    };
  }
  return completeState();
}
