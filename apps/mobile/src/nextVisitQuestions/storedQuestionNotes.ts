import { documentCaveatText } from './documentCaveat';
import type { EvidenceCaveat } from './types';

/** The caveats and the app-written photo and meal lines of a list, as stored.
 * They belong to the whole list of a visit, not to one of its questions. */
export interface QuestionListNotes {
  readonly caveats: readonly EvidenceCaveat[];
  readonly localNotices: readonly string[];
}

export interface StoredQuestionNotes extends QuestionListNotes {
  /** The sentence about cited documents without a confirmed exam date. */
  readonly documentNotice?: string;
}

type NotesSource = {
  readonly caveats: readonly EvidenceCaveat[];
  readonly localNotices?: readonly string[];
};

/** Copies what a loaded or generated list holds, once each. */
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

/** What every read-only view of a saved list shows below its questions.
 * Projects the loaded list only: no read, no model and no new evaluation. */
export function storedQuestionNotes(
  saved: NotesSource & {
    readonly questions: Parameters<typeof documentCaveatText>[0];
  },
): StoredQuestionNotes {
  const documentNotice = documentCaveatText(saved.questions);
  return {
    ...questionListNotes(saved),
    ...(documentNotice ? { documentNotice } : {}),
  };
}
