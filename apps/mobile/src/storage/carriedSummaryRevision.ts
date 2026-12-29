import { fingerprintText } from '../aiFeatures/integration/evidenceUtils';
import { parseConversationVisitQuestionReference } from '../ragConversation/conversationVisitQuestionReference';

/** Local change detectors for rows that can be rewritten under the same id. */
export const carriedRevision = {
  recap: (payloadJson: string) => fingerprintText(payloadJson),
  visit: (title: string | undefined, at: string) =>
    fingerprintText(JSON.stringify([title ?? null, at])),
  /** Of a turn only its prepared questions can change, by a deletion.
   * Normalize through the strict parser so v2 raw SQL rows and decoded turns match. */
  turn: (visitQuestions: unknown) =>
    visitQuestions
      ? fingerprintText(
          JSON.stringify(
            parseConversationVisitQuestionReference(visitQuestions) ??
              visitQuestions,
          ),
        )
      : '',
};
