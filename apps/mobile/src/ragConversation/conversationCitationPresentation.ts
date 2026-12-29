import type { EvidenceReference } from '@orot/agent-runtime';
import {
  isPublicWebReference,
  publicWebSources,
} from '../externalMedicalEvidence/publicWebSources';
import { t } from '../i18n';

/** Compact citations retain access to every actual source and its external provenance. */
export type LiveCitationPresentation = {
  label: string;
  caption: string;
  hint?: string;
  testID?: string;
};

/** Project only static chip text; URLs, action handlers and their ownership are resolved at press time. */
export function citationPresentation(reference: EvidenceReference) {
  if (isPublicWebReference(reference)) return undefined;
  const external = reference.sourceKind === 'external_medical';
  const locator = reference.locator as Record<string, unknown> | null;
  const title = external
    ? typeof locator?.title === 'string'
      ? locator.title
      : t('externalMedicalEvidence.source.literatureFallbackTitle')
    : reference.sourceKind === 'reviewed_memory'
      ? t('ragConversation.tool.sourceKind.reviewedMemory')
      : reference.sourceKind === 'generated_artifact'
        ? t('ragConversation.sourceKind.previousAiOutput')
        : t('ragConversation.sourceKind.healthRecord');
  const date = reference.effectiveTime?.slice(0, 10);
  const retrievedAt =
    typeof locator?.retrievedAt === 'string'
      ? locator.retrievedAt.slice(0, 10)
      : undefined;
  const provenance = external
    ? `${t('externalMedicalEvidence.source.provenance')}${retrievedAt ? t('externalMedicalEvidence.source.retrievedAtInline', { date: retrievedAt }) : ''}`
    : undefined;
  return {
    caption: external
      ? `${t('externalMedicalEvidence.source.providerCompact')}${retrievedAt ? t('externalMedicalEvidence.source.retrievedAtInline', { date: retrievedAt }) : ''}`
      : title + (date ? ` ${date}` : ''),
    label: t('ragConversation.conversation.linkEvidenceSource', {
      title,
      provenance: provenance ? ` ${provenance}` : '',
      date: date ? ` ${date}` : '',
    }),
    hint: external ? t('externalMedicalEvidence.source.openHint') : undefined,
  };
}

/**
 * Assign each existing reference the first displayed row position it owns.
 * A web reference owns one row per validated page; malformed web locators
 * still own their existing unavailable control. This is presentation only.
 */
export function liveCitationGroups(references: readonly EvidenceReference[]) {
  let count = 0;
  const groups = references.map((reference, index) => {
    const start = count;
    count += publicWebSources(reference)?.length ?? 1;
    return { reference, index, start };
  });
  return { count, groups };
}
