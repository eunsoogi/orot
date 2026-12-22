import type { JsonValue } from '@orot/model-runtime';
import type { EvidenceReference, TaskResponderInput } from './contracts';
import { scheduleInvalidResultCorrection } from './responseCorrectionState';
import { stop, type RuntimeContext } from './runtimeContext';

function validate<TResult>(
  context: RuntimeContext<TResult>,
  value: JsonValue,
  input: TaskResponderInput,
  citations: EvidenceReference[],
) {
  try {
    // Full-evidence tasks cannot accept a result with omitted sources.
    return context.options.task.requireAllEvidenceCitations &&
      citations.length !== input.evidence.items.length
      ? { status: 'invalid' as const, reason: 'Every supplied evidence item must be cited.' }
      : context.options.task.validateResult(value, input, citations);
  } catch {
    return { status: 'invalid' as const, reason: 'Task validation failed.' };
  }
}

function reduced<TResult>(
  context: RuntimeContext<TResult>,
  value: JsonValue,
  input: TaskResponderInput,
  citations: EvidenceReference[],
  reason: string,
) {
  const task = context.options.task;
  if (task.requireAllEvidenceCitations || context.signal.aborted) return;
  try {
    const proposed = task.recoverCorrectedSubset?.(value, input, citations, reason);
    if (!proposed) return;
    const needed = new Set(proposed.citationIds);
    const claimed = citations.filter((reference) => needed.has(reference.evidenceId));
    if (!claimed.length || claimed.length !== needed.size) return;
    return { value: proposed.value, citations: claimed };
  } catch {
    // Recovery is optional. An unrecognized or ambiguous subset remains invalid.
    return;
  }
}

/** A task-owned subset must pass the same validator and exact reference binding
 * as an intact result. The current response is authoritative; neither a prior
 * rejected attempt nor another model call is needed to settle a checked subset. */
export function validateTaskResponseResult<TResult>(
  context: RuntimeContext<TResult>,
  value: JsonValue,
  input: TaskResponderInput,
  citations: EvidenceReference[],
  admitsCorrection: (reason: string) => boolean,
) {
  const validation = validate(context, value, input, citations);
  if (validation.status !== 'invalid') return { validation, citations };

  const candidate = reduced(context, value, input, citations, validation.reason);
  if (candidate) {
    const approved = validate(context, candidate.value, input, candidate.citations);
    if (approved.status === 'valid')
      return { validation: approved, citations: candidate.citations };
  }
  if (
    admitsCorrection(validation.reason) &&
    scheduleInvalidResultCorrection(context, validation.reason, citations.length)
  )
    return;
  stop(context, 'The task result did not pass local validation.', 'invalid_output');
}
