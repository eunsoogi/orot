import { medicalDocumentExamDatePrefix } from '../medicalDocuments/medicalDocumentExamDate';

const PREFIX = 'medical_document: ';

/** The fields of one app-authored imported-document excerpt envelope. */
export type MedicalDocumentExcerpt = {
  readonly title: string | null;
  /** User-confirmed exam date (YYYY-MM-DD), or null when unconfirmed. */
  readonly examDate: string | null;
  readonly lines: readonly string[];
};

const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Recognizes only the app-authored `medical_document:` excerpt envelope
 * (see `medicalDocumentEvidenceContent` in @orot/rag). Any other shape returns
 * undefined, so callers keep their behavior for other content. `examDate` is
 * the user-confirmed exam date only; the import time is never an exam date.
 */
export function parseMedicalDocumentExcerpt(
  content: string,
): MedicalDocumentExcerpt | undefined {
  if (!content.startsWith(PREFIX)) return;
  try {
    const value: unknown = JSON.parse(content.slice(PREFIX.length));
    if (
      !object(value) ||
      !(value.title === null || typeof value.title === 'string') ||
      !(
        (value.examDateStatus === 'user_confirmed' &&
          typeof value.examDate === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/u.test(value.examDate)) ||
        (value.examDateStatus === 'unknown' && value.examDate === null)
      ) ||
      !Array.isArray(value.lines) ||
      value.lines.some(line => typeof line !== 'string')
    )
      return;
    return {
      title: value.title?.trim() ? value.title.trim() : null,
      examDate: value.examDate as string | null,
      lines: value.lines as string[],
    };
  } catch {
    return;
  }
}

/** Whether this citation is an imported document without a confirmed exam date. */
export const citesUndatedDocument = (citation: {
  readonly sourceKind: string;
  readonly content: string;
}) =>
  citation.sourceKind === 'personal_record' &&
  parseMedicalDocumentExcerpt(citation.content)?.examDate === null;

/** The page of a document excerpt locator, or null for any other locator. */
export function medicalDocumentPage(locator: unknown): number | null {
  if (!object(locator) || locator.kind !== 'document_range') return null;
  const page = locator.pageNumber;
  return typeof page === 'number' && Number.isSafeInteger(page) && page > 0
    ? page
    : null;
}

/** A stored exam date (local midnight with offset) as its calendar date. */
export function medicalDocumentExamDate(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/u.test(value)
    ? medicalDocumentExamDatePrefix(value)
    : null;
}
