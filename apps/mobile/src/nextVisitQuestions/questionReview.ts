import { reviewProblems, type ReviewedQuestion } from './questionProblems';
import type { NextVisitEvidenceReference, NextVisitQuestion } from './types';

/** Copies editable question fields while preserving each opaque citation reference. */
export function copyQuestions<TReference extends NextVisitEvidenceReference>(
  questions: readonly NextVisitQuestion<TReference>[],
): NextVisitQuestion<TReference>[] {
  return questions.map(question => ({
    ...question,
    citations: [...question.citations],
  }));
}

/** A list of one to five questions that each follow the rules and, unless a
 * question asks to clarify something, name a source. */
export function isValidReview<TReference extends NextVisitEvidenceReference>(
  entries: readonly ReviewedQuestion<TReference>[],
): boolean {
  const selected = entries.filter(entry => entry.selected);
  return (
    selected.length >= 1 &&
    selected.length <= 5 &&
    selected.every(({ question }) =>
      question.kind === 'clarification'
        ? question.citations.length === 0
        : question.citations.length > 0 || Boolean(question.legacySource),
    ) &&
    !reviewProblems(entries).blocked
  );
}
