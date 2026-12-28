import type { EvidenceSpan } from '@orot/domain';
import { t } from '../i18n';

export function reviewStateText(status: string): string {
  switch (status) {
    case 'reviewed':
      return t('medicalDocument.source.status.reviewed');
    case 'needs_review':
      return t('medicalDocument.source.status.needsReview');
    default:
      return t('medicalDocument.source.status.unreviewed');
  }
}

export function locatorText(span: EvidenceSpan): string {
  if (span.locator?.kind === 'document_range') {
    return t('medicalDocument.source.documentRange', {
      page: span.locator.pageNumber,
      start: span.locator.startOffset + 1,
      end: span.locator.endOffset,
    });
  }
  if (span.locator?.kind === 'text_range') {
    return t('medicalDocument.source.textRange', {
      start: span.locator.startOffset + 1,
      end: span.locator.endOffset,
    });
  }
  if (span.pageNumber !== undefined) {
    return t('medicalDocument.source.page', { page: span.pageNumber });
  }
  return t('medicalDocument.source.noLocator');
}
