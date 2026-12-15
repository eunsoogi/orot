import { createConversationDocumentRangeRecovery } from './conversationDocumentRangeRecovery';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { ConversationArtifactSource } from '../../conversationTools/conversationArtifactSources';
import type { AdmittedDocumentExcerpt } from '../../generatedReports/documentExcerptCoverage';
import { stableEvidenceReference } from './stableEvidenceReference';
import { RetainedSourceInvalidError } from './retainedSourceError';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { RagConversationOutcome } from '../../ragConversation/service';

export type ConversationRetentionBridge = {
  readonly documentRangeRecovery?: ReturnType<
    typeof createDocumentExcerptRun
  >['recovery'];
  onValidatedEvidence(value: readonly EvidenceReference[]): void;
  finish(outcome: RagConversationOutcome): Promise<{
    readonly outcome: RagConversationOutcome;
    readonly retained: boolean;
  }>;
};

/** Add only the receipt belonging to the exact original source captured by
 * the existing validated answer writer; don't turn a window into a new ID. */
export function attachDocumentExcerptCoverage(
  sources: readonly ConversationArtifactSource[],
  receipt?: AdmittedDocumentExcerpt,
): readonly ConversationArtifactSource[] {
  if (!receipt) return sources;
  const key = stableEvidenceReference(receipt.original);
  const matched = sources.filter(
    source =>
      'records' in source &&
      stableEvidenceReference(source.reference) === key &&
      source.records.some(
        row =>
          row.kind === 'evidence_span' &&
          row.id === receipt.original.evidenceId,
      ),
  );
  if (matched.length !== 1)
    throw new RetainedSourceInvalidError(
      'The source window could not be retained.',
    );
  return sources.map(source =>
    source === matched[0]
      ? { ...source, documentExcerptCoverage: receipt.coverage }
      : source,
  );
}

/** Each retained turn owns its own live range receipt, including on save retry. */
export function createDocumentExcerptRun(
  registry: LocalEvidenceReferenceRegistry,
) {
  let receipt: AdmittedDocumentExcerpt | undefined;
  return {
    recovery: createConversationDocumentRangeRecovery(registry, value => {
      receipt = value;
    }),
    current: () => receipt,
  };
}
