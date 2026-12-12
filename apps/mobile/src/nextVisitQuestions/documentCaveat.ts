import { parseMedicalDocumentExcerpt } from '../healthEvidence/medicalDocumentExcerpt';
import { t } from '../i18n';

/** The one document notice code; also the suffix of its test IDs. */
export const DOCUMENT_CAVEAT_CODE = 'documents_exam_date_unknown';

type ShownQuestion = {
  readonly citations: readonly {
    readonly sourceKind: string;
    readonly sourceId: string;
    readonly content: string;
  }[];
  readonly undatedDocumentIds?: readonly string[];
};

/**
 * Distinct cited documents with no confirmed exam date across the questions
 * shown. Fresh citations carry their excerpt; saved questions carry the ids
 * marked when they were saved. Questions saved before that mark count none.
 */
export function undatedDocumentCount(
  questions: readonly ShownQuestion[],
): number {
  const documents = new Set<string>();
  for (const question of questions) {
    question.undatedDocumentIds?.forEach(id => documents.add(id));
    for (const citation of question.citations)
      if (
        citation.sourceKind === 'personal_record' &&
        parseMedicalDocumentExcerpt(citation.content)?.examDate === null
      )
        documents.add(citation.sourceId);
  }
  return documents.size;
}

/** The notice sentence, or undefined when no shown question cites such a document. */
export function documentCaveatText(
  questions: readonly ShownQuestion[],
): string | undefined {
  const count = undatedDocumentCount(questions);
  return count > 0
    ? t('nextVisit.caveat.documents_exam_date_unknown', { count })
    : undefined;
}
