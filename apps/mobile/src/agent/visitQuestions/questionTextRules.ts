/** The one set of text rules for a visit question that a person can edit. The
 * review screens show each broken rule under the question; saving enforces it. */
export type VisitQuestionTextProblem =
  | 'question_too_long'
  | 'question_too_short'
  | 'question_without_mark'
  | 'question_not_korean'
  | 'question_repeated'
  | 'rationale_too_long'
  | 'rationale_too_short'
  | 'rationale_not_korean';

const HANGUL_SYLLABLE = /[\uac00-\ud7a3]/u;

/** The broken rules of one question on its own, in the order they are shown. */
export function visitQuestionTextProblems(question: {
  readonly questionText: string;
  readonly rationale: string;
}): VisitQuestionTextProblem[] {
  const text = question.questionText.trim();
  const rationale = question.rationale.trim();
  const problems: VisitQuestionTextProblem[] = [];
  // Nothing else is worth saying about a text that is not there yet.
  if (text.length < 2) problems.push('question_too_short');
  else {
    if (text.length > 300) problems.push('question_too_long');
    // Korean keyboards also type the full-width mark.
    if (!/[?？]$/u.test(text)) problems.push('question_without_mark');
    if (!HANGUL_SYLLABLE.test(text)) problems.push('question_not_korean');
  }
  if (rationale.length < 2) problems.push('rationale_too_short');
  else {
    if (rationale.length > 400) problems.push('rationale_too_long');
    if (!HANGUL_SYLLABLE.test(rationale)) problems.push('rationale_not_korean');
  }
  return problems;
}

/** Two questions are the same when only case or outer spaces differ. */
export const comparableQuestionText = (value: string) =>
  value.trim().toLocaleLowerCase('ko-KR');
