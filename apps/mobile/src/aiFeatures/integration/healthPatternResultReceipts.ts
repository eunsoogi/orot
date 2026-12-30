import { captureConversationSources } from './captureConversationSources';
import type { EvidenceReference } from '@orot/agent-runtime';
import type {
  EvidenceSourceReadResult,
  LocalEvidenceReferenceRegistry,
} from './evidenceRegistry';
import { decodeSavedHealthPattern } from '../../storage/savedHealthPattern';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { PatternResult, Selection } from './selectedHealthPatternTypes';

type Saved = NonNullable<RagConversationObserver['onRetentionCandidate']>;
type Receipt = {
  registry: LocalEvidenceReferenceRegistry;
  reproveSourceOwner(signal: AbortSignal): Promise<boolean>;
  providerId: string;
  modelId: string;
};
export function createHealthPatternResultReceipts() {
  const issued = new WeakMap<PatternResult, Receipt>();
  const saving = new WeakSet<PatternResult>();
  const saved = new WeakSet<PatternResult>();
  const current = (input: Selection) =>
    !input.signal.aborted && input.isCurrent();
  return {
    register(result: PatternResult, receipt: Receipt) {
      issued.set(result, receipt);
    },
    async openSource(
      result: PatternResult,
      reference: EvidenceReference,
      input: Selection,
    ): Promise<EvidenceSourceReadResult> {
      const receipt = issued.get(result);
      if (!receipt || !result.references.includes(reference) || !current(input))
        return { status: 'changed' };
      try {
        if (
          !(await receipt.reproveSourceOwner(input.signal)) ||
          !current(input)
        )
          return { status: 'changed' };
        const source = await receipt.registry.readSource(
          reference,
          input.signal,
        );
        return current(input) &&
          (await receipt.reproveSourceOwner(input.signal)) &&
          current(input)
          ? source
          : { status: 'changed' };
      } catch {
        return { status: 'unavailable' };
      }
    },
    /** Only a live app-owned conversation request may supply its existing retention callback.
     * Capturing the computed result never reruns the model or grants an archived source read. */
    async retain(
      result: PatternResult,
      input: Selection & {
        onRetentionCandidate: Saved;
        answer: string;
        requestText: string;
      },
    ): Promise<'saved' | 'failed'> {
      const receipt = issued.get(result);
      if (
        !receipt ||
        !current(input) ||
        saving.has(result) ||
        saved.has(result) ||
        !input.answer.trim() ||
        !input.requestText.trim()
      )
        return 'failed';
      const attachment = decodeSavedHealthPattern({
        ...result.comparison,
        version: result.comparison.status === 'observed' ? 2 : 1,
        window: result.window,
        status: result.status,
        presentation: result.presentation,
      });
      if (!attachment) return 'failed';
      saving.add(result);
      try {
        const captured = captureConversationSources(
          result.references,
          receipt.registry,
        );
        const citations = result.references.map(ref =>
          captured.mapping.get(JSON.stringify(ref)),
        );
        if (citations.some(ref => ref === undefined)) return 'failed';
        await input.onRetentionCandidate(
          {
            question: input.requestText,
            answer: input.answer,
            healthPattern: attachment,
            providerId: receipt.providerId,
            modelId: receipt.modelId,
            sources: captured.sources,
            citations: citations.filter(
              (reference): reference is EvidenceReference =>
                reference !== undefined,
            ),
          },
          input.signal,
        );
        // Canonical writer resolution means the atomic completion won, even if cancellation arrived afterward.
        saved.add(result);
        return 'saved';
      } catch {
        return 'failed';
      } finally {
        saving.delete(result);
      }
    },
  };
}
