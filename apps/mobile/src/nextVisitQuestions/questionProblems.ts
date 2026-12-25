import {
  comparableQuestionText,
  visitQuestionTextProblems,
  type VisitQuestionTextProblem,
} from '../agent/visitQuestions/questionTextRules';
import type { VisitQuestionRefusalReason } from '../agent/visitQuestions/saveRefusal';
import { t } from '../i18n';
import type { NextVisitEvidenceReference, NextVisitQuestion } from './types';

export type QuestionWording = Pick<
  NextVisitQuestion,
  'questionText' | 'rationale'
>;

/** One question of a review as the person sees it. */
export interface ReviewedQuestion<T extends NextVisitEvidenceReference> {
  readonly question: NextVisitQuestion<T>;
  readonly selected: boolean;
  /** The wording before the person changed it; absent while it is unchanged. */
  readonly original?: QuestionWording;
  /** Why the last save left this question out. */
  readonly refusal?: VisitQuestionRefusalReason;
}

const ruleLines = {
  question_too_long: 'visitQuestions.rule.questionTooLong',
  question_too_short: 'visitQuestions.rule.questionTooShort',
  question_without_mark: 'visitQuestions.rule.questionWithoutMark',
  question_not_korean: 'visitQuestions.rule.questionNotKorean',
  question_repeated: 'visitQuestions.rule.questionRepeated',
  rationale_too_long: 'visitQuestions.rule.rationaleTooLong',
  rationale_too_short: 'visitQuestions.rule.rationaleTooShort',
  rationale_not_korean: 'visitQuestions.rule.rationaleNotKorean',
} as const satisfies Record<VisitQuestionTextProblem, string>;

function refusalLine(
  reason: VisitQuestionRefusalReason,
  edited: boolean,
): string {
  if (reason === 'source_deleted')
    return t('visitQuestions.refused.sourceDeleted');
  // The person did not write an unsupported value into an unedited question:
  // the records it was made from no longer hold that value.
  return reason === 'unsupported_value' && edited
    ? t('visitQuestions.refused.unsupportedValue')
    : t('visitQuestions.refused.evidenceChanged');
}

function brokenRules<T extends NextVisitEvidenceReference>(
  entries: readonly ReviewedQuestion<T>[],
  entry: ReviewedQuestion<T>,
): VisitQuestionTextProblem[] {
  const { question, original } = entry;
  // A question saved under earlier rules stays as it is until it is edited;
  // only a missing text keeps the list from being saved again.
  const own = visitQuestionTextProblems(question).filter(
    problem =>
      !question.identity?.expectedRevision ||
      original ||
      problem === 'question_too_short' ||
      problem === 'rationale_too_short',
  );
  const text = comparableQuestionText(question.questionText);
  const repeated = entries.some(
    other =>
      other !== entry &&
      other.selected &&
      comparableQuestionText(other.question.questionText) === text,
  );
  return repeated && !own.includes('question_too_short')
    ? [...own, 'question_repeated']
    : own;
}

/** The lines to show under each question, and whether a selected question has
 * to be changed before the list can be saved. */
export function reviewProblems<T extends NextVisitEvidenceReference>(
  entries: readonly ReviewedQuestion<T>[],
): {
  readonly lines: readonly (readonly string[])[];
  readonly blocked: boolean;
} {
  const broken = entries.map(entry => brokenRules(entries, entry));
  return {
    lines: entries.map(({ refusal, original }, index) => [
      ...broken[index]!.map(problem => t(ruleLines[problem])),
      ...(refusal ? [refusalLine(refusal, Boolean(original))] : []),
    ]),
    blocked: entries.some(
      ({ selected }, index) => selected && broken[index]!.length > 0,
    ),
  };
}

/** The review entry after the person changed its question. Undoing the change
 * makes the question unedited again. A new text may no longer hold the value
 * that was refused, so only another save can tell. */
export function editedReviewEntry<
  T extends NextVisitEvidenceReference,
  E extends ReviewedQuestion<T>,
>(entry: E, question: NextVisitQuestion<T>): E {
  const { original, refusal, ...rest } = entry;
  const before = original ?? {
    questionText: entry.question.questionText,
    rationale: entry.question.rationale,
  };
  const sameWording = (wording: QuestionWording) =>
    wording.questionText === question.questionText &&
    wording.rationale === question.rationale;
  const keepsRefusal =
    refusal && (refusal !== 'unsupported_value' || sameWording(entry.question));
  return {
    ...rest,
    question,
    ...(sameWording(before) ? {} : { original: before }),
    ...(keepsRefusal ? { refusal } : {}),
  } as E;
}
