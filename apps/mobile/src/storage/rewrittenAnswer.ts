import type { ConversationArtifact } from './conversationArtifactTypes';

/** The mark of an answer that was rewritten in a way the app cannot verify
 * (#4446). A deletion of some of its visit questions is not such a rewrite (see
 * visitQuestionsTakenOut). No model reads a marked answer, and nothing is built
 * on it. SQL condition for the answer `id`. */
export const answerRewritten = (id: string) =>
  `EXISTS (SELECT 1 FROM conversation_invalid_parents rewritten WHERE rewritten.id = ${id})`;

/** The one rule for which marked answers a person cannot read either: those
 * that hold visit questions or a health pattern. Every other marked answer
 * stays on the screen. The two forms below must name the same kinds. */
const closedKinds = ['visitQuestions', 'healthPattern'] as const;

/** Whether a mark closes this answer to every reader. */
export const markCloses = (artifact: ConversationArtifact) =>
  closedKinds.some(kind => artifact[kind]);

/** SQL condition: the row `a` of conversation_artifacts is closed to every
 * reader. A list or a search treats it as an answer that was never stored. */
export const answerClosed = (a: string) =>
  `(${answerRewritten(`${a}.id`)} AND CASE WHEN json_valid(${a}.result_json) THEN ${closedKinds
    .map(kind => `json_type(${a}.result_json, '$.${kind}') IS NOT NULL`)
    .join(' OR ')} ELSE 0 END)`;
