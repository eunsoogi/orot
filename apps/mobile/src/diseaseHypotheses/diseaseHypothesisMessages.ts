import type { TaskResponderInput } from '@orot/agent-runtime';
import type { LanguageModelMessage } from '@orot/model-runtime';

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
        ...(contextPhotos(input.context)
          ? { conversationPhotoContext: contextPhotos(input.context) }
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

function contextPhotos(context: TaskResponderInput['context']) {
  if (typeof context !== 'object' || context === null || Array.isArray(context))
    return undefined;
  const value = (context as { readonly [key: string]: unknown })
    .conversationPhotoContext;
  return Array.isArray(value) && value.length ? value : undefined;
}
