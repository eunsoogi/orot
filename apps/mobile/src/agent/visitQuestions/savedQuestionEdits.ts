import type { VisitQuestion } from '@orot/domain';

type SavedWording = Pick<
  VisitQuestion,
  'questionText' | 'rationale' | 'priority'
>;

/** Whether the person changed the saved question. Its stored values decide, so
 * an edit that was undone counts as unchanged. The save and the card that offers
 * it share this rule, so the card never offers a save that writes nothing. */
export function editsSavedQuestion(
  stored: SavedWording,
  question: SavedWording,
): boolean {
  return (
    stored.questionText.trim() !== question.questionText.trim() ||
    stored.rationale?.trim() !== question.rationale?.trim() ||
    stored.priority !== question.priority
  );
}
