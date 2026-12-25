import type { LanguageModelResponse } from '@orot/model-runtime';
import type { ModelCallOutcome } from './modelCall';
import { restoreCutReply } from './replyOutputLimit';
import { decodeTaskResponse } from './taskResponseDecoding';

type VerifiedModelDecision =
  'require_evidence' | 'require_full_lookup' | 'repair_citation_envelope';

export type VerifiedModelReplay = (
  response: LanguageModelResponse,
) => Promise<VerifiedModelDecision | undefined>;

/** The only result of an interrupted read is a request for evidence.
 * No partial model text is retained or treated as an answer. */
export function requiredEvidenceDecision() {
  return {
    status: 'response',
    response: { text: '', finishReason: 'complete', toolCalls: [] },
    resumeWithRequiredEvidence: true,
  } as const;
}

/** Only an explicitly understood decision may continue a completed protected call.
 * A terminal response is retained separately after validation, never replayed here. */
export function restoreVerifiedModelDecision(raw: string): ModelCallOutcome | undefined {
  try {
    const { verifiedModelDecision, cutReply } = JSON.parse(raw);
    if (cutReply) return restoreCutReply(cutReply);
    if (verifiedModelDecision === 'require_evidence') return requiredEvidenceDecision();
    // An unreadable prefix completed normally. Reconstruct that same retry
    // without persisting a discarded response or re-running its generation.
    if (verifiedModelDecision === 'require_full_lookup')
      return { ...requiredEvidenceDecision(), resumeWithRequiredEvidence: 'full' };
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

/** Restore only an understood completed, non-protected journal response. */
export function restoreJournaledModelOutcome(raw: string): ModelCallOutcome | undefined {
  try {
    const value = JSON.parse(raw);
    if (value?.cutReply) return restoreCutReply(value.cutReply);
    if (
      value?.status === 'response' &&
      typeof value.response?.text === 'string' &&
      Array.isArray(value.response.toolCalls) &&
      typeof value.response.finishReason === 'string'
    ) {
      return value;
    }
  } catch {
    /* Corrupt private journal data never authorizes another remote operation. */
  }
  return undefined;
}
