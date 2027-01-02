import type { EvidenceReference } from '@orot/agent-runtime';
import type { ConversationArtifactSource } from '../../conversationTools/conversationArtifactSources';
import type { AdmittedDocumentExcerpt } from '../../generatedReports/documentExcerptCoverage';
import { captureEvidenceSource } from './captureEvidenceSources';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableJson } from './evidenceUtils';
import { attachDocumentExcerptCoverage } from './retainDocumentExcerptCoverage';

/** A recognized section of a photo that belongs to the request it was sent with. */
function conversationPhotoSource(
  reference: EvidenceReference | undefined,
): ConversationArtifactSource | undefined {
  const locator = reference?.locator as {
    readonly kind?: unknown;
    readonly requestId?: unknown;
    readonly sectionId?: unknown;
  } | null;
  return reference &&
    locator?.kind === 'conversation_photo' &&
    typeof locator.requestId === 'string' &&
    locator.sectionId === reference.evidenceId
    ? {
        kind: 'conversation_photo',
        reference,
        requestId: locator.requestId,
        sectionId: reference.evidenceId,
      }
    : undefined;
}

/** Capture generated parents as generated artifacts, never as clinical facts. */
export function captureConversationSources(
  references: readonly EvidenceReference[],
  registry: LocalEvidenceReferenceRegistry,
  documentExcerpt?: AdmittedDocumentExcerpt,
) {
  const mapping = new Map<string, EvidenceReference>();
  // Multiple dialogue turns can share the same original input; retain it once.
  const unique = new Map<string, ConversationArtifactSource>();
  for (const ref of references) {
    const key = JSON.stringify(ref);
    if (mapping.has(key)) continue;
    const source =
      conversationPhotoSource(registry.resolve(ref)) ??
      captureEvidenceSource(ref, registry);
    unique.set(stableJson(source), source);
    mapping.set(key, source.reference);
  }
  return {
    mapping,
    sources: attachDocumentExcerptCoverage(
      [...unique.values()],
      documentExcerpt,
    ),
  };
}
