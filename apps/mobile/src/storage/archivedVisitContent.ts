import { citesUndatedDocument } from '../healthEvidence/medicalDocumentExcerpt';
import { questionListNotes } from '../nextVisitQuestions/questionListNotes';
import { readVisitQuestionGeneration } from '../ragConversation/conversationVisitQuestionGeneration';
import type { ConversationVisitQuestionReference } from '../ragConversation/conversationVisitQuestionReference';

/** The part of a stored visit turn that its read-only card shows. Cited text
 * stays in storage: only the ids of undated documents leave it. */
export function archivedVisitContent(
  visit: ConversationVisitQuestionReference,
  artifact: Parameters<typeof readVisitQuestionGeneration>[0],
) {
  return {
    appointmentId: visit.appointmentId,
    questions: visit.candidates.map(question => ({
      id: question.identity!.id,
      questionText: question.questionText,
      rationale: question.rationale,
      priority: question.priority,
      undatedDocumentIds: question.citations
        .filter(citesUndatedDocument)
        .map(citation => citation.sourceId),
    })),
    notes: questionListNotes(readVisitQuestionGeneration(artifact)),
  };
}

export type ArchivedVisitContent = ReturnType<typeof archivedVisitContent>;
