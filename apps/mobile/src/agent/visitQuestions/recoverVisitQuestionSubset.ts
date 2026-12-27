import type { TaskResponderContract } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import { asQuestionObject } from './questionShape';
import {
  UNSUPPORTED_QUESTION_FACTS_REASON,
  VISIT_QUESTION_FORM_REASON,
} from './taskValidation';
import { QUESTION_DECISION_RELEVANCE_REASON } from './questionDecisionRelevance';
import type { VisitQuestionTaskResult } from './taskContract';

type VisitTask = TaskResponderContract<VisitQuestionTaskResult>;
type SelectCitationIds = NonNullable<VisitTask['embeddedResultCitationIds']>;

const rowScopedFailure = (reason: string) =>
  reason === UNSUPPORTED_QUESTION_FACTS_REASON ||
  reason === VISIT_QUESTION_FORM_REASON ||
  reason === QUESTION_DECISION_RELEVANCE_REASON;

/** Settle unchanged supported rows from a known Visit wire. The intact wire
 * must already bind its full reference set; no filtering can hide a broken
 * or foreign citation, conflicting evidence, or an unsafe response. */
export function recoverVisitQuestionSubset(
  validate: VisitTask['validateResult'],
  selectCitationIds: SelectCitationIds,
): NonNullable<VisitTask['recoverCorrectedSubset']> {
  return (raw, input, citations, reason) => {
    if (!rowScopedFailure(reason) || input.evidence.conflicts.length) return;
    const result = asQuestionObject(raw);
    const intactIds = selectCitationIds(raw, input);
    if (result?.status !== 'suggestions' || !Array.isArray(result.questions))
      return;
    const bound = new Set(citations.map(reference => reference.evidenceId));
    if (
      !intactIds ||
      intactIds.length !== bound.size ||
      bound.size !== citations.length ||
      intactIds.some(id => !bound.has(id))
    )
      return;

    const questions: JsonValue[] = [];
    for (const entry of result.questions) {
      const selected = validate(
        { status: 'suggestions', questions: [entry] },
        input,
      );
      if (
        selected.status === 'valid' &&
        selected.value.status === 'suggestions'
      ) {
        questions.push(entry);
      } else if (
        selected.status !== 'invalid' ||
        !rowScopedFailure(selected.reason)
      ) {
        return;
      }
    }
    if (!questions.length || questions.length === result.questions.length)
      return;

    // Only the runtime can bind and publish this reduced value; it rechecks
    // the complete current task (including mixed coverage and source authority).
    const value = { status: 'suggestions', questions };
    const citationIds = selectCitationIds(value, input);
    if (citationIds?.length) return { value, citationIds };
  };
}
