import { medicalDocumentLabel } from '../generatedReports/medicalDocumentReportDisplay';
import {
  medicalDocumentPage,
  parseMedicalDocumentExcerpt,
} from '../healthEvidence/medicalDocumentExcerpt';
import { t } from '../i18n';
import { nextVisitQuestionsCopy as copy } from './copy';
import type { NextVisitEvidenceReference } from './types';

/**
 * Names a fresh imported-document citation as `title · exam date · page`.
 * Any other evidence, and saved citations (whose content is not kept), return
 * undefined so callers keep their existing generic copy.
 */
export function documentCitationLabel(
  reference: NextVisitEvidenceReference,
): string | undefined {
  if (reference.sourceKind !== 'personal_record') return;
  const excerpt = parseMedicalDocumentExcerpt(reference.content);
  return excerpt
    ? medicalDocumentLabel({
        title: excerpt.title,
        examDate: excerpt.examDate,
        page: medicalDocumentPage(reference.locator),
      })
    : undefined;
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
  const reference = citations[citationIndex];
  return (
    (reference && documentCitationLabel(reference)) ??
    (citations.length === 1
      ? t('visitCard.singleSource')
      : `${copy.evidence.open} ${citationIndex + 1}`)
  );
}

/** Unique per position, so two spans of one source never share a key. */
export function citationKey(
  reference: NextVisitEvidenceReference,
  citationIndex: number,
): string {
  return `${reference.sourceKind}:${reference.sourceId}:${citationIndex}`;
}
