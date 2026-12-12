import type { LanguageModelResponse } from '@orot/model-runtime';
import type { ModelCallOutcome } from './modelCall';
import { decodeTaskResponse } from './taskResponseDecoding';

type VerifiedModelDecision = 'require_evidence' | 'repair_citation_envelope';

export type VerifiedModelReplay = (
  response: LanguageModelResponse,
) => Promise<VerifiedModelDecision | undefined>;

/** Only an explicitly understood decision may continue a completed protected call.
 * A terminal response is retained separately after validation, never replayed here. */
export function restoreVerifiedModelDecision(raw: string): ModelCallOutcome | undefined {
  try {
    const { verifiedModelDecision } = JSON.parse(raw);
    if (verifiedModelDecision === 'require_evidence')
      return {
        status: 'response',
        response: { text: '', finishReason: 'complete', toolCalls: [] },
        resumeWithRequiredEvidence: true,
      };
    if (verifiedModelDecision === 'repair_citation_envelope')
      return {
        status: 'response',
        response: {
          text: '',
          finishReason: 'complete',
          toolCalls: [],
          // The parser reproduces the same closed error; no previous answer is needed.
          structuredOutput: { type: 'result', citations: null },
        },
      };
  } catch {
    // A malformed receipt cannot authorize a fresh provider request.
  }
}

export async function isRepairableCitationEnvelope(response: LanguageModelResponse) {
  if (response.finishReason !== 'complete' || response.toolCalls.length) return false;
  return (
    (await decodeTaskResponse(response)).reason ===
    'The task responder returned an invalid envelope: citations.'
  );
}
