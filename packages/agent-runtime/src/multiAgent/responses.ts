import { bindResultPublication } from './workflowResultPublication';
import { stagedResponderDecoderArgs } from './stagedResponderDecoder';
import { attachStagedConsultedSources } from './stagedConsultedFinal';
import {
  admitsResponseCorrection,
  scheduleInvalidResultCorrection,
} from './responseCorrectionState';
import { validateTaskResponseResult } from './validateTaskResponseResult';
import { executionLimit } from './executionLimits';
import { reportCoverageDiagnostics } from './coverageDiagnostics';
import { clarificationMessageFromValidation } from './clarificationResult';
import { canContinueWithPartialEvidence, hasBlockingCoverage } from './coveragePolicy';
import type { JsonValue, LanguageModelResponse } from '@orot/model-runtime';
import type { TaskResponderContract, TaskResponderInput } from './contracts';
import { referencesFromBatch } from './evidence';
import { citationReferences } from './protocol';
import { outputExceedsLimit } from './researchResponse';
import { completeState, stop } from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { decodeTaskResponse } from './taskResponseDecoding';
import { missingNativeEvidenceKind } from './nativeEvidenceRequirements';
import { isEvidenceIndependentResult } from './evidenceIndependentResult';
import { omitsAuditedCitationEnvelopeEcho } from './auditedLocalStagedCompletion';
export async function consumeResponderResponse<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  response: LanguageModelResponse,
  input: TaskResponderInput,
  revised: boolean,
  correctionAttempted = false,
): Promise<Partial<WorkflowState>> {
  if (context.signal.aborted) {
    context.outcome = context.timedOut()
      ? {
          status: 'budget_exceeded',
          reason: 'The run exceeded its time limit.',
        }
      : { status: 'cancelled', providerStop: 'underlying_call_unconfirmed' };
    return completeState();
  }
  if (response.finishReason !== 'complete' || response.toolCalls.length > 0) {
    stop(
      context,
      'The selected model returned an incomplete or unsupported response.',
      'invalid_output',
    );
    return completeState();
  }
  const payloadCap = executionLimit(state.budget, 'maxPayloadBytes');
  if (await outputExceedsLimit(response, payloadCap)) {
    stop(context, 'The task responder output exceeded the payload limit.', 'budget_exceeded');
    return completeState();
  }
  const correctionCap =
    correctionAttempted && response.structuredOutput !== undefined ? payloadCap : undefined;
  const { output: decoded, reason } = await decodeTaskResponse<TResult>(
    response,
    context.options.decodedPropertyProbe,
    ...stagedResponderDecoderArgs(context, input, correctionCap),
  );
  const admitsCorrection = (rejection: string) =>
    admitsResponseCorrection(context, response, rejection, correctionAttempted);
  if (!decoded) {
    if (admitsCorrection(reason!)) {
      try {
        const instruction = context.options.task.correctionInstructionForInvalidEnvelope?.(reason!);
        if (instruction?.trim()) {
          // The same correction path rechecks budget, freshness and final validation.
          context.responseCorrectionInstruction = instruction.trim();
          if (omitsAuditedCitationEnvelopeEcho(context, input, reason))
            context.responseCorrectionOmitRejectedResponse = true;
          return completeState();
        }
      } catch {}
    }
    stop(context, reason!, 'invalid_output');
    return completeState();
  }
  if (decoded.type === 'request_evidence') {
    if (context.finalizeForConversationSize) {
      stop(context, 'The final answer step did not offer any tools.', 'invalid_output');
      return completeState();
    }
    if (context.options.provider.capabilities.toolCalling && context.options.tools.length > 0) {
      stop(
        context,
        'The model must request evidence through a provider tool call.',
        'invalid_output',
      );
      return completeState();
    }
    if (
      (revised && state.budget.executionLimits !== 'unbounded') ||
      state.researchCycles >= executionLimit(state.budget, 'maxResearchCycles')
    ) {
      stop(context, 'The task still needs evidence after the bounded research cycle.');
      return completeState();
    }
    return {
      phase: 'evidence_research',
      evidenceNeed: decoded.need,
      pendingOperation: undefined,
    };
  }
  if (missingNativeEvidenceKind(context)) {
    stop(
      context,
      'The task requires a source-kind lookup before its final answer.',
      'invalid_output',
    );
    return completeState();
  }
  const independent = isEvidenceIndependentResult(
    context.options.task,
    decoded.value as JsonValue,
    input,
  );
  if (independent && decoded.citations.length) {
    const independentCitationReason =
      'An evidence-independent response must not claim source citations.';
    if (
      context.options.task.correctsIndependentResultCitations &&
      input.evidence.items.length > 0 &&
      admitsCorrection(independentCitationReason) &&
      scheduleInvalidResultCorrection(context, independentCitationReason, decoded.citations.length)
    )
      return completeState();
    stop(context, independentCitationReason, 'invalid_output');
    return completeState();
  }
  const partial =
    !independent &&
    !context.options.task.acceptsIncompleteEvidence?.(decoded.value as JsonValue, input) &&
    hasBlockingCoverage(
      input.evidence,
      context.options.task.allowBoundedExternalEvidence,
      context.options.task.allowRankedLocalEvidence,
      context.options.task.allowPagedGeneratedArtifacts,
    );
  if (partial && !canContinueWithPartialEvidence(context.options.task, input.evidence)) {
    reportCoverageDiagnostics(
      input.evidence,
      context.options.task,
      context.options.onCoverageDiagnostic,
    );
    let taskClarificationMessage: string | undefined;
    try {
      const validation = context.options.task.validateResult(decoded.value as JsonValue, input);
      if (
        context.options.task.correctsResultOverIncompleteEvidence &&
        validation.status === 'invalid' &&
        input.evidence.items.length > 0 &&
        admitsCorrection(validation.reason) &&
        scheduleInvalidResultCorrection(context, validation.reason, decoded.citations.length)
      )
        return completeState();
      taskClarificationMessage = clarificationMessageFromValidation(validation);
    } catch {
      // A validator failure cannot make incomplete evidence sufficient.
    }
    context.outcome = {
      status: 'needs_clarification',
      reason: 'The available evidence has gaps, conflicts, truncation, or no coverage.',
      // Incomplete coverage still blocks results; only task-approved resolution copy may pass.
      ...(taskClarificationMessage ? { message: taskClarificationMessage } : {}),
      coverage: input.evidence.coverage,
    };
    return completeState();
  }
  const bound = citationReferences(decoded.citations, input.evidence);
  if (!bound) {
    const foreign = 'The result cited evidence outside the current validated evidence set.';
    if (admitsCorrection(foreign)) {
      try {
        const instruction = context.options.task.correctionInstructionForInvalidEnvelope?.(foreign);
        if (instruction?.trim()) {
          context.responseCorrectionInstruction = instruction.trim();
          return completeState();
        }
      } catch {}
    }
    stop(context, foreign, 'invalid_output');
    return completeState();
  }
  const checked = validateTaskResponseResult(
    context,
    decoded.value as JsonValue,
    input,
    bound,
    admitsCorrection,
  );
  if (!checked) return completeState();
  const { validation, citations } = checked;
  if (
    validation.status === 'valid' &&
    context.options.task.citationsCoverResult &&
    !context.options.task.citationsCoverResult(validation.value, citations, input)
  ) {
    const uncovered = 'The citation list did not include every evidence reference in the result.';
    if (admitsCorrection(uncovered)) {
      try {
        const instruction =
          context.options.task.correctionInstructionForInvalidEnvelope?.(uncovered);
        if (instruction?.trim()) {
          context.responseCorrectionInstruction = instruction.trim();
          return completeState();
        }
      } catch {}
    }
    stop(context, uncovered, 'invalid_output');
    return completeState();
  }
  if (validation.status === 'needs_clarification') {
    context.outcome = {
      status: 'needs_clarification',
      reason: 'The task requires clarification before it can return a result.',
      // Keep task-approved copy distinct from generic runtime failure reasons.
      message: validation.message,
      coverage: input.evidence.coverage,
    };
    return completeState();
  }
  if (partial) {
    if (!citations.length) {
      stop(context, 'A partial result requires cited evidence.', 'invalid_output');
      return completeState();
    }
  }
  if (!partial) attachStagedConsultedSources(input, validation.value, citations);
  bindResultPublication(context, response);
  context.outcome = {
    status: 'result',
    value: validation.value,
    citations,
    ...(partial ? { partialEvidence: true } : {}),
  };
  return {
    ...completeState(),
    evidenceReferences: referencesFromBatch(input.evidence),
  };
}
export function requireTaskContract<TResult>(contract: TaskResponderContract<TResult>): boolean {
  return Boolean(
    contract.taskType.trim() && contract.taskVersion.trim() && contract.systemPrompt.trim(),
  );
}
