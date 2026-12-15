import { captureConversationSources } from './captureConversationSources';
import type { EvidenceReference } from '@orot/agent-runtime';
import type {
  EvidenceSourceReadResult,
  LocalEvidenceReferenceRegistry,
} from './evidenceRegistry';
import { selectedPatternSleepSourceFence } from './selectedPatternMemberEvidence';
import { decodeSavedHealthPattern } from '../../storage/savedHealthPattern';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { PatternResult, Selection } from './selectedHealthPatternTypes';

type Saved = NonNullable<RagConversationObserver['onRetentionCandidate']>;
type Receipt = {
  registry: LocalEvidenceReferenceRegistry;
  reproveSourceOwner(signal: AbortSignal): Promise<boolean>;
  reproveScope(signal: AbortSignal): Promise<boolean>;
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
      // The route checks protection again after the registry returns. Hold
      // the sleep epoch through that final await so a mutation cannot expose
      // a stale episode between validation and display.
      const fence = selectedPatternSleepSourceFence(
        receipt.registry,
        reference,
      );
      if (fence && !fence.proof) return { status: 'unavailable' };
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
          current(input) &&
          (!fence || fence.proof?.current())
          ? source
          : { status: 'changed' };
      } catch {
        return { status: 'unavailable' };
      } finally {
        fence?.proof?.dispose();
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
    ): Promise<boolean> {
      const receipt = issued.get(result);
      if (
        !receipt ||
        !current(input) ||
        saving.has(result) ||
        saved.has(result) ||
        !input.answer.trim() ||
        !input.requestText.trim()
      )
        return false;
      const attachment = decodeSavedHealthPattern({
        version: 1,
        window: result.window,
        status: result.status,
        presentation: result.presentation,
        planId: result.comparison.planId,
        exposureSplit: result.comparison.exposureSplit,
        outcomeDifference: result.comparison.outcomeDifference,
        worthwhileDifference: result.comparison.worthwhileDifference,
        lower: result.comparison.lower,
        upper: result.comparison.upper,
      });
      if (!attachment) return false;
      saving.add(result);
      try {
        if (!(await receipt.reproveScope(input.signal)) || !current(input))
          return false;
        const captured = await captureConversationSources(
          result.references,
          receipt.registry,
          input.signal,
        );
        const citations = result.references.map(ref =>
          captured.mapping.get(JSON.stringify(ref)),
        );
        if (
          citations.some(ref => ref === undefined) ||
          !current(input) ||
          !(await receipt.reproveScope(input.signal)) ||
          !current(input)
        )
          return false;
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
        return true;
      } catch {
        return false;
      } finally {
        saving.delete(result);
      }
    },
  };
}
