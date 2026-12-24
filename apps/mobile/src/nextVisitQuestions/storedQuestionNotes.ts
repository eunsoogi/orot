import { documentCaveatText } from './documentCaveat';
import {
  questionListNotes,
  type NotesSource,
  type QuestionListNotes,
} from './questionListNotes';

export interface StoredQuestionNotes extends QuestionListNotes {
  /** The sentence about cited documents without a confirmed exam date. */
  readonly documentNotice?: string;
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
