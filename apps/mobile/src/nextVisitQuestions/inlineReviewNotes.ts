import type { InlineVisitReview } from './inlineVisitReview';
import { questionListNotes, type QuestionListNotes } from './questionListNotes';
import type { NextVisitEvidenceReference } from './types';

/** The caveats and notices of the questions that the review holds. New
 * candidates speak for their own generation; saved rows only when alone. A
 * restored candidate has no generation data, so it shows none: `caveats` then
 * belongs to the saved list and is not a substitute. */
export function inlineReviewNotes<T extends NextVisitEvidenceReference>(
  state: InlineVisitReview<T>,
): QuestionListNotes {
  return questionListNotes(
    state.items.some(item => item.origin === 'candidate')
      ? state.generationMetadata
      : state.savedNotes,
  );
}
