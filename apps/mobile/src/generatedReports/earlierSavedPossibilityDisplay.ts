import { t } from '../i18n';
import type { GeneratedReportDetail } from './types';

/** An earlier session can display saved report text, never source actions. */
export function earlierSavedPossibilityDisplay(
  detail: GeneratedReportDetail,
): GeneratedReportDetail {
  const notice = t('medicalDocument.examDate.newReportDocument');
  return {
    ...(detail.documentNotices?.includes(notice)
      ? { documentNotices: [notice] }
      : {}),
    paragraphs: detail.paragraphs,
    savedReportCreatedAt: detail.savedReportCreatedAt,
    conversationPossibility: detail.conversationPossibility,
    possibilityOriginalCurrent: detail.possibilityOriginalCurrent,
  };
}
