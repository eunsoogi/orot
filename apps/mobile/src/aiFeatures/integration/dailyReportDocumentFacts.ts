import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import { medicalDocumentExamDate } from '../../medicalDocuments/medicalDocumentExamDate';
import { t } from '../../i18n';
import { readableMoment } from './readableHealthMaterial';

type DocumentValue = Extract<
  LocalHealthEvidenceRecord,
  { kind: 'source_record' | 'evidence_span' }
>;

/** Excerpt characters sent per document section. */
export const dailyReportDocumentPreviewLimit = 500;

export function isDailyReportDocument(
  item: LocalHealthEvidenceRecord,
): item is DocumentValue {
  return item.kind === 'source_record' || item.kind === 'evidence_span';
}

const examDate = (date: string | null) =>
  date
    ? t('medicalDocument.citation.examDate', { date })
    : t('medicalDocument.citation.examDateUnknown');

/**
 * An imported document fact names the document and its exam date, or says it
 * is unconfirmed; an excerpt fact carries the stored text with the document's
 * name, exam date and page. Nothing is estimated, and the import time is never
 * presented as the exam date. The import time is in the zone of the report.
 */
export function dailyReportDocumentFact(
  item: DocumentValue,
  values: readonly LocalHealthEvidenceRecord[],
  timeZone: string,
): { detail: string; displayDetail: string; parentIndex: number } {
  const parentIndex =
    item.kind === 'evidence_span'
      ? values.findIndex(
          candidate =>
            candidate.kind === 'source_record' &&
            candidate.record.id === item.record.sourceRecordId,
        )
      : -1;
  const parent = item.kind === 'source_record' ? item : values[parentIndex];
  if (parent?.kind !== 'source_record')
    throw new Error('Document excerpt has no admitted document.');
  const title = parent.record.title ?? t('dailyReport.document.untitled');
  const date = medicalDocumentExamDate(parent.record);
  if (item.kind === 'source_record') {
    const detail = `가져온 의료 문서: ${title} · 검사일: ${date ?? '미확인(추정하지 않음)'} · 가져온 시각: ${readableMoment(item.record.ingestedAt, timeZone)}`;
    return {
      detail,
      displayDetail: t('dailyReport.document', {
        title,
        examDate: examDate(date),
      }),
      parentIndex,
    };
  }
  const text =
    item.record.text.length > dailyReportDocumentPreviewLimit
      ? `${item.record.text.slice(0, dailyReportDocumentPreviewLimit)}…`
      : item.record.text;
  const page = item.record.pageNumber;
  const where = page === undefined ? '' : ` ${page}쪽`;
  return {
    detail: `${title}${where} 발췌 (검사일: ${date ?? '미확인'}): ${text}`,
    displayDetail: t('dailyReport.documentExcerpt', {
      title,
      examDate: examDate(date),
      page:
        page === undefined
          ? ''
          : ` ${t('medicalDocument.citation.page', { page })}`,
      text,
    }),
    parentIndex,
  };
}
