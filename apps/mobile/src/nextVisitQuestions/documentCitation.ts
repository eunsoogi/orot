import { medicalDocumentLabelParts } from '../generatedReports/medicalDocumentReportDisplay';
import {
  medicalDocumentPage,
  parseMedicalDocumentExcerpt,
} from '../healthEvidence/medicalDocumentExcerpt';
import { t } from '../i18n';
import { nextVisitQuestionsCopy as copy } from './copy';
import type { NextVisitEvidenceReference } from './types';

/** Title, exam date (or unconfirmed) and page of a fresh document citation. */
function documentCitationParts(
  reference: NextVisitEvidenceReference,
): string[] | undefined {
  if (reference.sourceKind !== 'personal_record') return;
  const excerpt = parseMedicalDocumentExcerpt(reference.content);
  return excerpt
    ? medicalDocumentLabelParts({
        title: excerpt.title,
        examDate: excerpt.examDate,
        page: medicalDocumentPage(reference.locator),
      })
    : undefined;
}

/**
 * Names a fresh imported-document citation as `title · exam date · page`.
 * Any other evidence, and saved citations (whose content is not kept), return
 * undefined so callers keep their existing generic copy.
 */
export function documentCitationLabel(
  reference: NextVisitEvidenceReference,
): string | undefined {
  return documentCitationParts(reference)?.join(' · ');
}

/** A document citation's parts, with its position added only when another
 * citation of the same question would otherwise read the same. */
function distinctDocumentParts(
  citations: readonly NextVisitEvidenceReference[],
  citationIndex: number,
): string[] | undefined {
  const reference = citations[citationIndex];
  const parts = reference && documentCitationParts(reference);
  if (!parts) return;
  const label = parts.join(' · ');
  const repeated = citations.some(
    (other, index) =>
      index !== citationIndex && documentCitationLabel(other) === label,
  );
  return repeated
    ? [...parts, t('visitCard.sourceOrdinal', { number: citationIndex + 1 })]
    : parts;
}

/** The visible text of a cited excerpt: document lines, never the envelope. */
export function citationExcerptText(
  reference: NextVisitEvidenceReference,
): string {
  if (reference.sourceKind !== 'personal_record') return reference.content;
  const excerpt = parseMedicalDocumentExcerpt(reference.content);
  return excerpt ? excerpt.lines.join('\n') : reference.content;
}

/** The citation button label on a question card. */
export function citationButtonLabel(
  citations: readonly NextVisitEvidenceReference[],
  citationIndex: number,
): string {
  return (
    distinctDocumentParts(citations, citationIndex)?.join(' · ') ??
    (citations.length === 1
      ? t('visitCard.singleSource')
      : `${copy.evidence.open} ${citationIndex + 1}`)
  );
}

/** Spoken name for a document citation button: the action first, then the
 * parts separated by pauses instead of read-aloud dots. Other citations keep
 * their visible text as their name. */
export function citationAccessibilityLabel(
  citations: readonly NextVisitEvidenceReference[],
  citationIndex: number,
): string | undefined {
  const parts = distinctDocumentParts(citations, citationIndex);
  return parts
    ? [t('visitCard.openDocumentSource'), ...parts].join(', ')
    : undefined;
}

/** Unique per position, so two spans of one source never share a key. */
export function citationKey(
  reference: NextVisitEvidenceReference,
  citationIndex: number,
): string {
  return `${reference.sourceKind}:${reference.sourceId}:${citationIndex}`;
}
