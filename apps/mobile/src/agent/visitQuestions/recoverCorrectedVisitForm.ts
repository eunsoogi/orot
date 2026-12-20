import type { TaskResponderContract } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import { asQuestionObject, readKoreanQuestionText } from './questionShape';
import { VISIT_QUESTION_FORM_REASON } from './taskValidation';
import type { VisitQuestionTaskResult } from './taskContract';

/** Called only after the intact Visit validator has checked every candidate's
 * source, clinical safety and numbers and identified question form alone. */
export const recoverCorrectedVisitForm: NonNullable<
  TaskResponderContract<VisitQuestionTaskResult>['recoverCorrectedSubset']
> = (raw, input, citations, reason) => {
  const result = asQuestionObject(raw);
  if (
    reason !== VISIT_QUESTION_FORM_REASON ||
    result?.status !== 'suggestions' ||
    !Array.isArray(result.questions) ||
    input.evidence.conflicts.length ||
    citations.some(reference => reference.sourceKind !== 'personal_record')
  )
    return;

  // The stock API decoder expands only a permitted omitted/partial literal
  // mirror before binding. An unused, foreign or incomplete normalized mirror
  // must not disappear when the app removes a rejected question.
  const bound = new Set(citations.map(reference => reference.evidenceId));
  const all = new Set<string>();
  const used = new Set<string>();
  const questions: JsonValue[] = [];
  for (const original of result.questions) {
    const question = asQuestionObject(original);
    if (
      !question ||
      (question.kind !== undefined && question.kind !== 'confirmed_fact') ||
      !Array.isArray(question.evidenceIds) ||
      !question.evidenceIds.length
    )
      return;
    const text = readKoreanQuestionText(question.questionText, 300);
    if (!text) return;
    const ids: string[] = [];
    for (const id of question.evidenceIds) {
      if (typeof id !== 'string' || !bound.has(id)) return;
      ids.push(id);
      all.add(id);
    }
    if (/[?？]$/u.test(text)) {
      questions.push(original);
      for (const id of ids) used.add(id);
    }
  }
  if (
    !questions.length ||
    questions.length === result.questions.length ||
    all.size !== citations.length
  )
    return;
  return {
    value: { status: 'suggestions', questions },
    citationIds: [...used],
  };
};
