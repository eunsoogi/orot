import { subscribeReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

/** Fence one saved-list read with commit events instead of re-reading. Every
 * committed change that can alter the list (a reviewed-question save for this
 * visit, a source removal, whose triggers can delete saved rows, or a local
 * data clear) announces itself after its commit. If one arrives while the
 * read runs, the read is outdated and fails as changed; otherwise its single
 * snapshot is published without a second read. */
export function fenceSavedVisitQuestionRead(appointmentId: string) {
  let changed = false;
  const mark = () => {
    changed = true;
  };
  const stops = [
    subscribeReviewedQuestionCommit(appointmentId, mark),
    subscribeLocalSourceDeletion(mark),
    subscribeLocalDataClear(mark),
  ];
  return {
    assertCurrent() {
      if (changed)
        throw new SavedVisitQuestionsReadError('changed_saved_questions');
    },
    stop() {
      for (const stop of stops) stop();
    },
  };
}
