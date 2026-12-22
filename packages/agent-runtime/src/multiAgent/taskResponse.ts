import { executionLimit } from './executionLimits';
import { steeringFinalBoundary } from './steeringFinalBoundary';
import type { LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import type { ModelCallOutcome } from './modelCall';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import { observeModelStage } from './modelStageDiagnostics';
import { consumeResponderResponse } from './responses';
import { canceled, completeState, reportTaskStreamEvent, stop } from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { consumeNativeToolCall } from './nativeTools';
import { callConversationalResponder } from './conversationalResponder';
import { prepareRevisionFinalization, isReadyToFinalize } from './revisionFinalization';
import { planScopedFollowupRead } from './scopedFollowupRead';
import { finishModelFailure, runTaskCorrection } from './taskResponseCorrection';
export { finishModelFailure } from './taskResponseCorrection';
import { runStagedNativeAnalysis } from './stagedNativeAnalysis';
import { shouldStageOverflowingNativeInitialRead } from './stagedNativeInitialBudget';
import { shouldStageOverflowingNativeRevision } from './stagedNativeRevisionBudget';
import { createTaskTextObserver } from './taskTextObserver';
import { callPartitionedTaskResponse, finalResultInputs } from './partitionedTaskResponse';

/** Applies task validation and, when explicitly requested, its correction calls. */
export async function consumeTaskModelResponse<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  input: TaskResponderInput,
  revised: boolean,
): Promise<Partial<WorkflowState>> {
  context.responseCorrectionInstruction = undefined;
  context.responseCorrectionOmitRejectedResponse = undefined;
  if (
    context.options.task.stagedNativeAnalysis ||
    shouldStageOverflowingNativeInitialRead(context, state, request, input, revised) ||
    (await shouldStageOverflowingNativeRevision(context, state, request, input, revised))
  ) {
    const result = await runStagedNativeAnalysis(context, state, request, input);
    if ('state' in result) return result.state ?? completeState();
    const consumed = await consumeInitialOutcome(
      context,
      result.finalState,
      result.outcome,
      result.finalInput,
      revised,
      false,
    );
    return steeringFinalBoundary(context, result.finalState, {
      ...consumed,
      modelCalls: Math.max(result.finalState.modelCalls, consumed.modelCalls ?? 0),
    });
  }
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
    const readinessOnly = 'readinessOnly' in staged && staged.readinessOnly;
    if (
      'decisionRequest' in staged &&
      staged.decisionRequest &&
      staged.offeredTools &&
      readinessOnly
    ) {
      const followup = await planScopedFollowupRead(
        context,
        state,
        staged.outcome.response,
        staged.decisionRequest,
        staged.offeredTools,
      );
      if (followup) return followup;
    }
    if (
      readinessOnly &&
      (await isReadyToFinalize(staged.outcome.response, state, 'needs_another_read'))
    ) {
      stop(
        context,
        'Another read and its full tool catalog exceed the current context budget.',
        'budget_exceeded',
      );
      return completeState();
    }
    if (!readinessOnly && staged.outcome.response.toolCalls.length)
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

  if (response.recovered) return response.recovered;
  // Count the bounded mandatory-search retry in the same checkpoint as ordinary calls.
  const result = await consumeInitialOutcome(
    context,
    response.state,
    response.outcome,
    input,
    revised,
    true,
    request,
  );
  return steeringFinalBoundary(context, response.state, {
    ...result,
    modelCalls: Math.max(response.state.modelCalls, result.modelCalls ?? 0),
  });
}

/** Common final validation and task correction, after any mandatory lookup handoff. */
async function consumeInitialOutcome<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  outcome: ModelCallOutcome | undefined,
  input: TaskResponderInput,
  revised: boolean,
  allowNativeTool = true,
  originalRequest?: LanguageModelRequest,
): Promise<Partial<WorkflowState>> {
  if (!outcome) return completeState();
  if (outcome.status !== 'response') return finishModelFailure(context, outcome);
  if (allowNativeTool) {
    const toolCall = await consumeNativeToolCall(
      context,
      state,
      outcome.response,
      false,
      originalRequest,
    );
    if (toolCall) return toolCall;
  }
  // Every app route corrects through this loop; other callers never admit one.
  context.correctedRejections = new Set();
  try {
    return await correctUntilSettled(
      context,
      state,
      outcome.response,
      input,
      await consumeResponderResponse(context, state, outcome.response, input, revised),
    );
  } finally {
    context.correctedRejections = undefined;
  }
}

/** Each pass answers one admitted rejection. The admission, not a call count,
 * bounds the loop: a repeated rejection or answer schedules nothing. */
async function correctUntilSettled<TResult>(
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
