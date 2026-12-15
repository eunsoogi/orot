import type { TaskResponderInput } from '@orot/agent-runtime';
import type { LanguageModelMessage } from '@orot/model-runtime';
import { conversationPhotoContextLines } from '../healthEvidence/conversationEvidenceText';

/** Keep exact observed evidence and citations together; the compact envelope
 * already carries the output contract and does not need to repeat it here. */
export function diseaseHypothesisMessages(
  input: TaskResponderInput,
  includeOutputInstructions = true,
): readonly LanguageModelMessage[] {
  return [
    {
      role: 'user',
      content: JSON.stringify({
        request: input.request,
        evidence: input.evidence.items.map(item => ({
          content: item.content,
          evidenceId: item.evidenceId,
          sourceKind: item.sourceKind,
          effectiveTime: item.effectiveTime,
          reviewState: item.reviewState,
        })),
        // Dated Conversation photo descriptions: supporting context that is
        // never cited, never a diagnosis and never an exam date.
        ...(conversationPhotoContextLines(input.context)
          ? {
              conversationPhotoContext: conversationPhotoContextLines(
                input.context,
              ),
            }
          : {}),
        coverage: input.evidence.coverage,
        conflicts: input.evidence.conflicts,
        ...(includeOutputInstructions
          ? {
              outputInstructions:
                'Return supportingEvidence and contraryEvidence as arrays of exact evidenceId strings. Top-level citations must contain the same cited IDs, without duplicates or extra IDs.',
            }
          : {}),
      }),
    },
  ];
}
