import {
  comparableQuestionText,
  visitQuestionTextProblems,
} from './questionTextRules';
import { visitQuestionCitationKey } from './evidence';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import type {
  VisitQuestionCandidate,
  VisitQuestionEvidenceItem,
} from './taskContract';

export { isUpcomingConfirmedCalendarAppointment } from './appointmentFreshness';

/** What the questions cite. An AI result that was only read is not a citation,
 * so a later change of it cannot refuse a question. */
export function collectVisitQuestionCitations(
  questions: readonly VisitQuestionCandidate[],
): VisitQuestionEvidenceItem[] {
  const citations = new Map<string, VisitQuestionEvidenceItem>();
  for (const question of questions)
    for (const citation of question.citations)
      citations.set(visitQuestionCitationKey(citation), citation);
  return [...citations.values()];
}

/** Limits of the whole list, counting the saved questions that stay in it. */
export function assertVisitQuestionList(
  questions: readonly VisitQuestionCandidate[],
): void {
  if (questions.length < 1 || questions.length > 5) {
    throw new Error(
      'Choose between one and five visit questions before saving.',
    );
  }
  const texts = questions.map(question =>
    comparableQuestionText(question.questionText),
  );
  if (new Set(texts).size !== texts.length)
    throw new Error('The reviewed list contains a duplicate question.');
}

/** Text rules for a new question and for a saved question that was edited. */
export function assertVisitQuestionWording(
  question: VisitQuestionCandidate,
): void {
  if (
    visitQuestionTextProblems(question).length > 0 ||
    (question.priority !== 'routine' && question.priority !== 'important') ||
    (question.kind === 'clarification'
      ? question.citations.length !== 0
      : question.citations.length < 1 && !question.legacySource) ||
    (question.legacySource !== undefined &&
      (question.kind === 'clarification' ||
        question.citations.length !== 0 ||
        !question.legacySource.id ||
        !question.legacySource.revision)) ||
    question.citations.length > 3
  ) {
    throw new Error(
      'A reviewed question is missing its text, reason, priority, or evidence.',
    );
  }
}

/** A new question may cite only sources that were read for this save. */
export function assertNewVisitQuestionEvidence(
  question: VisitQuestionCandidate,
  metadataByCitation: VisitQuestionEvidenceCollection['metadataByCitation'],
): void {
  if (question.legacySource)
    throw new Error('Only a saved question can lack its evidence.');
  const citationKeys = question.citations.map(visitQuestionCitationKey);
  const context = question.generatedArtifactContext ?? [];
  if (context.some(item => item.sourceKind !== 'generated_artifact'))
    throw new Error('Generated context must reference retained artifacts.');
  if (new Set(citationKeys).size !== citationKeys.length) {
    throw new Error('A question contains duplicate evidence links.');
  }
  for (const citation of [...question.citations, ...context]) {
    if (!metadataByCitation.has(visitQuestionCitationKey(citation))) {
      throw new Error(
        'A reviewed question refers to evidence outside the current result set.',
      );
    }
  }
}
