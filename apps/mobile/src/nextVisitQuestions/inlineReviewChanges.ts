import { editsSavedQuestion } from '../agent/visitQuestions/savedQuestionEdits';
import type { InlineVisitReview } from './inlineVisitReview';
import type { NextVisitEvidenceReference } from './types';

/** What a save would do to the stored list. `count` is the number of questions
 * with new content; a saved question that was only moved or deselected changes
 * the list without being counted. */
export function inlineReviewChanges<T extends NextVisitEvidenceReference>({
  items,
  savedQuestions,
}: InlineVisitReview<T>): {
  readonly changed: boolean;
  readonly count: number;
} {
  const stored = new Map(
    savedQuestions.map(question => [question.identity!.id, question]),
  );
  const selected = items.filter(item => item.selected);
  const count = selected.filter(({ question }) => {
    const before = stored.get(question.identity!.id);
    return !before || editsSavedQuestion(before, question);
  }).length;
  const kept = selected
    .map(({ question }) => question.identity!.id)
    .filter(id => stored.has(id));
  const sameList =
    kept.length === stored.size &&
    [...stored.keys()].every((id, index) => id === kept[index]);
  return { changed: count > 0 || !sameList, count };
}
