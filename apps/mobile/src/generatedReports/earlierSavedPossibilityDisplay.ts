import type { GeneratedReportDetail } from './types';

/** An earlier session can display saved report text, never source actions. */
export function earlierSavedPossibilityDisplay(
  detail: GeneratedReportDetail,
): GeneratedReportDetail {
  return {
    paragraphs: detail.paragraphs,
    savedReportCreatedAt: detail.savedReportCreatedAt,
    conversationPossibility: detail.conversationPossibility,
    possibilityOriginalCurrent: detail.possibilityOriginalCurrent,
  };
}
