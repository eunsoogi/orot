import type { EvidenceCaveat } from './types';

/** The caveats and the app-written photo and meal lines of a list, as stored.
 * They belong to the whole list of a visit, not to one of its questions. */
export interface QuestionListNotes {
  readonly caveats: readonly EvidenceCaveat[];
  readonly localNotices: readonly string[];
}

export type NotesSource = {
  readonly caveats: readonly EvidenceCaveat[];
  readonly localNotices?: readonly string[];
};

/** Copies what a loaded or generated list holds, once each. Conversation turns
 * load this module, so it must not import the display-only document notice. */
export function questionListNotes(
  ...sources: readonly (NotesSource | undefined)[]
): QuestionListNotes {
  return {
    caveats: [...new Set(sources.flatMap(source => source?.caveats ?? []))],
    localNotices: [
      ...new Set(sources.flatMap(source => source?.localNotices ?? [])),
    ],
  };
}

/** The photo and meal lines for a card below an answer. A line that the answer
 * text already holds is not drawn a second time, before or after a restart. */
export const noticesBelowAnswer = (
  notices: readonly string[],
  answerText?: string,
) => notices.filter(line => !answerText?.includes(line));
