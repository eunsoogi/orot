import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { citesOnlyLocalFile } from '../../ragConversation/ephemeralLocalFileCitations';
import type { ConversationRetentionBridge } from './retainDocumentExcerptCoverage';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

/**
 * Hands a validated file answer to the ordinary conversation save. The file is
 * this turn's only evidence and is never stored, so the saved turn has no
 * source rows. It records only whether the answer cited the file.
 */
export function selectedFileRetention(input: {
  readonly observer: RagConversationObserver;
  readonly file: NonNullable<RagConversationObserver['selectedLocalFile']>;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly question: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly signal: AbortSignal;
  readonly protectedCurrent: () => Promise<boolean>;
}): ConversationRetentionBridge {
  const { observer, file, registry, signal } = input;
  return {
    onValidatedEvidence() {},
    async finish(outcome) {
      const save = observer.onRetentionCandidate;
      if (
        !save ||
        outcome.status !== 'answer' ||
        signal.aborted ||
        !(await input.protectedCurrent())
      )
        return { outcome, retained: false };
      try {
        await save(
          {
            question: input.question,
            answer: outcome.answer,
            providerId: input.providerId,
            modelId: input.modelId,
            attachedFile: {
              mediaType: file.mediaType,
              cited: citesOnlyLocalFile(outcome.citations, registry, file),
            },
            sources: [],
            citations: [],
          },
          signal,
        );
        return { outcome, retained: true };
      } catch {
        // A stopped turn is not a failed save, and has nothing to save again.
        if (!signal.aborted) observer.onRetentionFailure?.();
        return { outcome, retained: false };
      }
    },
  };
}
