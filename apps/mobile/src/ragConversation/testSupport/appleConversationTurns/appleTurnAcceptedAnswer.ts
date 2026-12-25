import type { GroundedRagAnswer } from '../../task';

export type AcceptedAnswerKind = NonNullable<GroundedRagAnswer['answerKind']>;

let accepted: AcceptedAnswerKind | undefined;

/** Notes the kind of an answer when the app's own final checks accept it. A raw model
 * reply, a preview or a refused answer is never noted. Wraps the app's module. */
export function trackAcceptedAnswers(
  actual: typeof import('../../conversationWorkflowOutcome'),
): typeof actual {
  return {
    ...actual,
    async conversationWorkflowOutcome(result, ...rest) {
      const outcome = await actual.conversationWorkflowOutcome(result, ...rest);
      accepted =
        result.status === 'result' && outcome.status === 'answer'
          ? result.value.answerKind
          : undefined;
      return outcome;
    },
  };
}

/** The kind noted since the last call. Turns run one after another. */
export function takeAcceptedAnswerKind() {
  const kind = accepted;
  accepted = undefined;
  return kind;
}

/** The app's result, with the kind of an answer it accepted. */
export const answerStatus = (turn: {
  readonly status: string;
  readonly validatedAnswerKind?: AcceptedAnswerKind;
}) =>
  turn.validatedAnswerKind
    ? `${turn.status} (${turn.validatedAnswerKind})`
    : turn.status;
