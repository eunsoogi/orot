import type {
  RestoredSavedVisitQuestions,
  SavedVisitQuestionsLoadState,
} from '../../aiFeatures/integration/savedVisitQuestionTypes';
import { touchesSessions } from '../../aiFeatures/integration/savedVisitQuestionCommitFence';

/** Committed changes seen while a saved Visit read was in flight: the saved
 * question rows removed, the conversations hidden or restored (undefined:
 * any), and how many change events overlapped it. */
export type HeldChanges = {
  removed: Set<string>;
  /** Removals may have been lost: any row may be gone. */
  lost: boolean;
  sessions: (string | undefined)[];
  events: number;
};

export const noHeldChanges = (): HeldChanges => ({
  removed: new Set(),
  lost: false,
  sessions: [],
  events: 0,
});

/** Whether hiding or restoring a conversation can change a shown result. */
export function restsOnSession(
  saved: RestoredSavedVisitQuestions,
  session: string | undefined,
) {
  return touchesSessions(saved.generatedSessions ?? [], session);
}

/** Whether a committed removal took one of these saved question rows. */
export function removesSavedQuestion(
  saved: RestoredSavedVisitQuestions,
  removed: ReadonlySet<string>,
) {
  return saved.questions.some(question => removed.has(question.identity.id));
}

/** Whether a read result must be read again before it is published: a row
 * it returned was removed, or a conversation it rests on was hidden or
 * restored, since the read started; or a read that a change overlapped
 * failed. */
export function readAgainAfter(
  saved: SavedVisitQuestionsLoadState,
  held: HeldChanges,
) {
  if (saved.status !== 'ready')
    return held.events > 0 || saved.failureReason === 'changed_saved_questions';
  return (
    held.lost ||
    removesSavedQuestion(saved, held.removed) ||
    held.sessions.some(session => restsOnSession(saved, session))
  );
}
