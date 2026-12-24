import type { LanguageModelResponse } from '@orot/model-runtime';
import type { RuntimeContext } from './runtimeContext';

/** Admit the first correction as before. A later one needs an app-owned report
 * whose answer changed and now fails for a reason not corrected yet, so a model
 * that stops advancing can never repeat a paid request. */
export function admitsResponseCorrection<TResult>(
  context: RuntimeContext<TResult>,
  response: Pick<LanguageModelResponse, 'text' | 'structuredOutput'>,
  reason: string,
  correctionAttempted: boolean,
): boolean {
  // A cut reply may already have used the one extra request of this answer.
  if (context.options.replyOutputLimit !== undefined && context.extraReplyRequestUsed) return false;
  const seen = context.correctedRejections;
  const keys = [
    `reason:${reason}`,
    `answer:${response.text}\u0000${JSON.stringify(response.structuredOutput) ?? ''}`,
  ];
  if (
    correctionAttempted &&
    (!seen ||
      context.options.task.correctUntilUnchanged !== true ||
      keys.some((key) => seen.has(key)))
  )
    return false;
  for (const key of keys) seen?.add(key);
  return true;
}

/** Schedule the task's own correction for an invalid result, including its
 * separate opt-in for not replaying specific invalid cited reports. */
export function scheduleInvalidResultCorrection<TResult>(
  context: RuntimeContext<TResult>,
  reason: string,
  citationCount: number,
): boolean {
  let instruction: string | undefined;
  try {
    instruction = context.options.task.correctionInstructionForInvalidResult?.(reason)?.trim();
  } catch {
    // A failed optional correction cannot validate a rejected report.
  }
  if (!instruction) return false;
  context.responseCorrectionInstruction = instruction;
  try {
    if (citationCount > 0 && context.options.task.omitRejectedResponseForInvalidResult?.(reason))
      context.responseCorrectionOmitRejectedResponse = true;
  } catch {
    // An optional presentation policy cannot change result validation.
  }
  return true;
}
