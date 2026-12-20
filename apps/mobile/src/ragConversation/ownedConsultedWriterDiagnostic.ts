import type { TaskResponderInput } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import { providerDiagnostic } from '../providers/diagnostics';
import { unsupportedClinicalClaimReason } from './clinicalClaimValidation';
import { isObject } from './taskHistory';

/** Called only after the unchanged validator rejected the exact owned writer.
 * Report a closed class, never a matched word, field text or source identity. */
export function reportOwnedConsultedClinicalRejection(
  value: JsonValue,
  input: TaskResponderInput,
) {
  try {
    if (!isObject(value)) return;
    const answer =
      typeof value.answer === 'string'
        ? value.answer
        : isObject(value.answer)
          ? Object.values(value.answer)
              .filter((text): text is string => typeof text === 'string')
              .join('\n')
          : '';
    const reason = unsupportedClinicalClaimReason(answer, input);
    if (reason) providerDiagnostic('rag', 'validation', reason);
  } catch {
    // Observation must not replace the original rejection, trigger a retry, or reveal input.
  }
}
