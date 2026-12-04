import type { VisitQuestion } from '@orot/domain';
import type { RecordRepository } from '@orot/storage';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { RestoredVisitQuestion } from './savedVisitQuestionTypes';
import {
  hasStaleVisitQuestionEvidence,
  readCurrentTranscriptInvalidations,
} from './transcriptInvalidations';
import { subscribeReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { citationsUseDeletion } from '../../ragConversation/conversationHealthDeletion';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { subscribeCommittedTranscriptCorrection } from '../../storage/transcriptCorrectionVisibility';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

/** Fence one saved-list read with commit events instead of re-reading. Every
 * committed change that can alter the list announces itself after its
 * commit: a reviewed-question save for this visit or a local data clear
 * outdates the read; a source removal outdates it only when it can touch the
 * read's citations (the same scope its storage triggers apply); a transcript
 * correction is checked against the read's transcript evidence. With no such
 * event the single snapshot is published without a second read. */
export function fenceSavedVisitQuestionRead(appointmentId: string) {
  let outdated = false;
  let corrected = false;
  const deletions: (ReadonlySet<string> | undefined)[] = [];
  const outdate = () => {
    outdated = true;
  };
  const stops = [
    subscribeReviewedQuestionCommit(appointmentId, outdate),
    subscribeLocalDataClear(outdate),
    subscribeLocalSourceDeletion((_origin, ids) => deletions.push(ids)),
    subscribeCommittedTranscriptCorrection(() => {
      corrected = true;
    }),
  ];
  return {
    /** Judge the events seen during one restored read. Transcript
     * invalidations are read again only after a committed correction. */
    async assertCurrent(
      input: {
        readonly records: RecordRepository;
        readonly registry: LocalEvidenceReferenceRegistry;
      },
      questions: readonly RestoredVisitQuestion[],
      rows: readonly VisitQuestion[],
    ) {
      const citations = questions.flatMap(question =>
        [
          ...question.citations,
          ...(question.generatedArtifactContext ?? []),
        ].map(item => input.registry.resolve(item) ?? item),
      );
      if (
        outdated ||
        deletions.some(ids => !ids || citationsUseDeletion(citations, ids))
      )
        throw new SavedVisitQuestionsReadError('changed_saved_questions');
      if (!corrected) return;
      const stale = await readCurrentTranscriptInvalidations(input.records);
      if (rows.some(row => hasStaleVisitQuestionEvidence(stale, row)))
        throw new SavedVisitQuestionsReadError('stale_artifact');
    },
    stop() {
      for (const stop of stops) stop();
    },
  };
}
