import type { RestoredSavedVisitQuestions } from '../../aiFeatures/integration/savedVisitQuestionTypes';
import { citationsUseDeletion } from '../../ragConversation/conversationHealthDeletion';

/** Whether a committed deletion can touch shown saved questions, judged on
 * their resolved (original) citations. */
export function savedQuestionsUseDeletion(
  saved: RestoredSavedVisitQuestions,
  deletedIds: ReadonlySet<string>,
) {
  return citationsUseDeletion(
    saved.questions.flatMap(question =>
      question.citations.map(item => saved.resolveCitation?.(item) ?? item),
    ),
    deletedIds,
  );
}
