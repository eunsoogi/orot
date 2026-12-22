import type {
  ObservedVoiceCaptionLine,
  ObservedVoiceCaptions,
} from './observedVoiceCaptions';

/** What "this answer" means when a save is asked for on a call: one spoken
 * answer in the app's own caption text, the answer the conversation already
 * stores, or an answer whose text the app does not have. */
export type CallAnswerTarget =
  | Readonly<{ kind: 'heard'; order: number; text: string }>
  | Readonly<{ kind: 'stored' | 'unknown' }>;

/**
 * Pick the most recent spoken answer of one call. The newest user line is the
 * save request itself, so the answer is what the assistant said before it. The
 * words around a save ("I will save it", "saved") are not an answer: they come
 * after a request that asked for a save, and a later request skips them.
 */
export function heardCallAnswers() {
  /** Save requests of this call by caption order, with their length then. */
  const requests = new Map<number, number>();
  const asksToSave = (line: ObservedVoiceCaptionLine | undefined) =>
    // A line that grew also holds a newer question, whose answer counts.
    line !== undefined && requests.get(line.order) === line.text.length;
  return (
    captions: ObservedVoiceCaptions | undefined,
    spoke: boolean,
  ): CallAnswerTarget => {
    const lines = (captions?.lines ?? []).filter(line => line.text.trim());
    const answers = lines.flatMap((line, index) =>
      line.role === 'assistant'
        ? [{ ...line, after: lines[index - 1] as typeof line | undefined }]
        : [],
    );
    // Past its bound the record no longer holds the newest words.
    if (captions?.truncated || (spoke && !answers.length))
      return { kind: 'unknown' };
    const request = lines.filter(line => line.role === 'user').at(-1);
    const earlier = answers.filter(
      line => !request || line.order < request.order,
    );
    // The request may have no caption. The words after the newest user line can
    // then be the answer, so never pass them over for an older stored one.
    if (!earlier.length && answers.length && !asksToSave(request)) {
      const { order, text } = answers.at(-1)!;
      return { kind: 'heard', order, text };
    }
    if (request) requests.set(request.order, request.text.length);
    const answer = earlier.filter(line => !asksToSave(line.after)).at(-1);
    return answer
      ? { kind: 'heard', order: answer.order, text: answer.text }
      : { kind: 'stored' };
  };
}
