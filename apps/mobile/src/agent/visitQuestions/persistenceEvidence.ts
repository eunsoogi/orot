import { visitQuestionCitationKey } from './evidence';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import { hasUnsupportedDateOrValue } from './questionFacts';
import {
  VisitQuestionRefusedError,
  type RefusedVisitQuestion,
} from './saveRefusal';
import type { VisitQuestionCandidate } from './taskContract';

/** Runs one check per question. A refusal takes only its own question out of the
 * list; any other failure still stops the whole save. */
export function acceptedQuestions<
  Q extends Pick<VisitQuestionCandidate, 'identity'>,
>(
  questions: readonly Q[],
  refused: RefusedVisitQuestion[],
  check: (question: Q) => void,
): Q[] {
  const accepted: Q[] = [];
  for (const question of questions) {
    try {
      check(question);
      accepted.push(question);
    } catch (error) {
      if (!(error instanceof VisitQuestionRefusedError) || !question.identity)
        throw error;
      refused.push({ id: question.identity.id, reason: error.reason });
    }
  }
  return accepted;
}

/** The draft may have been edited after model validation, so its dates and
 * values are checked again, against the text that it was written from. */
export function assertVisitQuestionFacts(
  question: VisitQuestionCandidate,
  metadataByCitation: VisitQuestionEvidenceCollection['metadataByCitation'],
  appointmentDate: string,
): void {
  const text = `${question.questionText.trim()} ${question.rationale.trim()}`;
  const { citations } = question;
  const shown = citations.flatMap(citation =>
    (
      metadataByCitation.get(visitQuestionCitationKey(citation))
        ?.shownContents ?? []
    ).map(content => ({ ...citation, content })),
  );
  if (
    hasUnsupportedDateOrValue(text, citations, appointmentDate) &&
    (!shown.length ||
      hasUnsupportedDateOrValue(
        text,
        [...citations, ...shown],
        appointmentDate,
      ))
  )
    throw new VisitQuestionRefusedError(
      'unsupported_value',
      'A reviewed question contains a date or value that its evidence does not support.',
    );
}
