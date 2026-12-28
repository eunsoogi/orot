import type { DisplayMessage } from './conversationDisplayMessage';

/** A question that was continued stays where it was asked: it is neither a new
 * live turn nor the last one, whatever was asked after it. */
export function splitContinuedInPlace(messages: readonly DisplayMessage[]) {
  return {
    live: withoutContinuedInPlace(messages),
    /** The question and its answer, with the ids of their saved row. */
    continued(requestId: string, questionId: number, answerId: number) {
      const at = messages.findIndex(
        message =>
          message.continuedInPlace &&
          message.role === 'assistant' &&
          message.toolMessageId === requestId,
      );
      const [question, answer] = [messages[at - 1], messages[at]];
      return question?.continuedInPlace && answer && !answer.incomplete
        ? [
            { ...question, id: questionId },
            { ...answer, id: answerId },
          ]
        : [];
    },
  };
}

export const withoutContinuedInPlace = <Message extends object>(
  messages: readonly Message[],
) =>
  messages.some(isContinued)
    ? messages.filter(message => !isContinued(message))
    : messages;

const isContinued = (message: object) =>
  'continuedInPlace' in message && message.continuedInPlace === true;
