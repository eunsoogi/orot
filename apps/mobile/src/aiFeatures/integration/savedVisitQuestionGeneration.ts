import { VisitQuestionGenerationSchema } from '@orot/domain';
import type { VisitQuestion } from '@orot/domain';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

/** Read the stored generation metadata as saved. Showing it compares no
 * source revision: historical hashes never authorize evidence, and reuse
 * validates each link on its own. */
export function readQuestionGeneration(row: VisitQuestion) {
  if (!row.generation)
    return {
      caveats: [],
      notices: [],
      complete: false,
      undatedDocumentIds: [],
    } as const;
  const parsed = VisitQuestionGenerationSchema.safeParse(row.generation);
  if (!parsed.success)
    throw new SavedVisitQuestionsReadError('invalid_question');
  // Generations saved before the marker existed have none, so they gain no notice.
  const undatedDocumentIds = [
    ...new Set(
      parsed.data.sources
        .filter(source => source.examDateUnknown)
        .map(source => source.sourceId),
    ),
  ];
  return {
    caveats: parsed.data.caveats,
    notices: parsed.data.notices ?? [],
    complete: true,
    undatedDocumentIds,
  };
}

/** The saved app-written photo and meal lines of a list, once each. */
export function savedGenerationNotices(rows: readonly VisitQuestion[]) {
  return [...new Set(rows.flatMap(row => readQuestionGeneration(row).notices))];
}
