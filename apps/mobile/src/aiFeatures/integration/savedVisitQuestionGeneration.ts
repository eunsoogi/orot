import { VisitQuestionGenerationSchema } from '@orot/domain';
import type { VisitQuestion } from '@orot/domain';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

/** Read the stored generation metadata as saved. Showing it compares no
 * source revision: historical hashes never authorize evidence, and reuse
 * validates each link on its own. */
export function readQuestionGeneration(row: VisitQuestion) {
  if (!row.generation) return { caveats: [], complete: false } as const;
  const parsed = VisitQuestionGenerationSchema.safeParse(row.generation);
  if (!parsed.success)
    throw new SavedVisitQuestionsReadError('invalid_question');
  return { caveats: parsed.data.caveats, complete: true };
}
