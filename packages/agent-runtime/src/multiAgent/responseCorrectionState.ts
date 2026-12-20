import type { RuntimeContext } from './runtimeContext';

/** Keep the existing one-shot correction rule, including its separate
 * opt-in for not replaying specific invalid cited reports. */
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
