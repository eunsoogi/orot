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
      ? { status: 'budget_exceeded', reason: 'The run exceeded its time limit.' }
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
  if (await outputExceedsLimit(response, executionLimit(state.budget, 'maxPayloadBytes'))) {
    stop(context, 'The task responder output exceeded the payload limit.', 'budget_exceeded');
    return completeState();
  }
  const { output: decoded, reason } = await decodeTaskResponse<TResult>(
    response,
    context.options.decodedPropertyProbe,
  );
  if (!decoded) {
    if (!correctionAttempted) {
      try {
        const instruction = context.options.task.correctionInstructionForInvalidEnvelope?.(reason!);
        if (instruction?.trim()) {
          // The same one-shot correction path rechecks budget, freshness and final validation.
          context.responseCorrectionInstruction = instruction.trim();
          return completeState();
        }
      } catch {
        // Malformed output stays terminal when task-specific guidance fails.
      }
    }
    stop(context, reason!, 'invalid_output');
    return completeState();
  }
  if (decoded.type === 'request_evidence') {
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
    stop(
      context,
      'An evidence-independent response must not claim source citations.',
      'invalid_output',
    );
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
  const citations = citationReferences(decoded.citations, input.evidence);
  if (!citations) {
    if (!correctionAttempted) {
      try {
        const instruction = context.options.task.correctionInstructionForInvalidEnvelope?.(
          'The result cited evidence outside the current validated evidence set.',
        );
        if (instruction?.trim()) {
          context.responseCorrectionInstruction = instruction.trim();
          return completeState();
        }
      } catch {
        // Failed guidance never authorizes unbound or duplicate citations.
      }
    }
    stop(
      context,
      'The result cited evidence outside the current validated evidence set.',
      'invalid_output',
    );
    return completeState();
  }
  let validation;
  try {
    // Exhaustive batch tasks cannot silently accept an otherwise valid result with missing sources.
    validation =
      context.options.task.requireAllEvidenceCitations &&
      citations.length !== input.evidence.items.length
        ? { status: 'invalid' as const, reason: 'Every supplied evidence item must be cited.' }
        : context.options.task.validateResult(decoded.value as JsonValue, input, citations);
  } catch {
    validation = { status: 'invalid' as const, reason: 'Task validation failed.' };
  }
  if (validation.status === 'invalid') {
    let correctionInstruction: string | undefined;
    if (!correctionAttempted) {
      try {
        correctionInstruction = context.options.task.correctionInstructionForInvalidResult?.(
          validation.reason,
        );
      } catch {
        // Task correction guidance cannot turn a failed local validation into an accepted result.
      }
    }
    if (correctionInstruction?.trim()) {
      context.responseCorrectionInstruction = correctionInstruction.trim();
      try {
        if (
          citations.length > 0 &&
          context.options.task.omitRejectedResponseForInvalidResult?.(validation.reason)
        )
          context.responseCorrectionOmitRejectedResponse = true;
      } catch {
        // An optional presentation policy cannot change result validation.
      }
      return completeState();
    }
    stop(context, 'The task result did not pass local validation.', 'invalid_output');
    return completeState();
  }
  if (
    validation.status === 'valid' &&
    context.options.task.citationsCoverResult &&
    !context.options.task.citationsCoverResult(validation.value, citations)
  ) {
    const uncovered = 'The citation list did not include every evidence reference in the result.';
    if (!correctionAttempted) {
      try {
        const instruction =
          context.options.task.correctionInstructionForInvalidEnvelope?.(uncovered);
        if (instruction?.trim()) {
          context.responseCorrectionInstruction = instruction.trim();
          return completeState();
        }
      } catch {
        // Failed guidance never accepts a result whose citations omit its own sources.
      }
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
