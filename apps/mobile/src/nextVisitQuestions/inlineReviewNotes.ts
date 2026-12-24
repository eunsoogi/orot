import type { InlineVisitReview } from './inlineVisitReview';
import {
  questionListNotes,
  type QuestionListNotes,
} from './storedQuestionNotes';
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

/** The notes of the saved rows once the selected rows are committed. The commit
 * stores this generation's notes with its own new rows and keeps what the
 * remaining saved rows had. The list was merged when it was read, so a removed
 * row cannot be told apart here; the next read of the list settles it. */
export function committedReviewNotes<T extends NextVisitEvidenceReference>(
  state: InlineVisitReview<T>,
): QuestionListNotes {
  const selected = state.items.filter(item => item.selected);
  const generation = state.generationMetadata;
  return questionListNotes(
    selected.some(item => item.origin === 'saved')
      ? state.savedNotes
      : undefined,
    selected.some(
      item =>
        item.origin === 'candidate' &&
        generation?.questionIds.includes(item.question.identity!.id),
    )
      ? generation
      : undefined,
  );
}
