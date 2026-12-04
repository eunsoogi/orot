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
  removedRecord,
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
  type RemovedRecord,
} from '../../storage/localDataClearEvents';
import { subscribeCommittedTranscriptCorrection } from '../../storage/transcriptCorrectionVisibility';
import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

/** Fence one saved-list read with commit events instead of re-reading. Every
 * committed change that can alter the list announces itself after its
 * commit: a reviewed-question save for this visit or a local data clear
 * outdates the read; a source removal outdates it only when it can touch the
 * read's citations (the same scope its storage triggers apply); a transcript
 * correction is checked against the read's transcript evidence; a committed
 * conversation hide or removal (an event without IDs) outdates a read that
 * restored a previous AI source. With no such event the single snapshot is
 * published without a second read. */
export function fenceSavedVisitQuestionRead(appointmentId: string) {
  let outdated = false;
  let corrections = 0;
  let conversations = false;
  // Each deletion keeps the facts its own event carried: a later removal of
  // a reused ID must not change how an earlier one is judged.
  const deletions: {
    readonly ids?: ReadonlySet<string>;
    readonly facts: ReadonlyMap<string, RemovedRecord | undefined>;
  }[] = [];
  const outdate = () => {
    outdated = true;
  };
  const stops = [
    subscribeReviewedQuestionCommit(appointmentId, outdate),
    subscribeLocalDataClear(outdate),
    subscribeLocalSourceDeletion((_origin, ids) =>
      deletions.push({
        ids,
        facts: new Map([...(ids ?? [])].map(id => [id, removedRecord(id)])),
      }),
    ),
    subscribeCommittedTranscriptCorrection(() => {
      corrections++;
    }),
    subscribeConversationVisibility(() => {
      conversations = true;
    }),
  ];
  return {
    /** Judge every event seen during one restored read, including those
     * that arrive while this check waits. Transcript invalidations are read
     * again only after a committed correction, and again if another one
     * commits meanwhile. */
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
      let checked = 0;
      for (;;) {
        if (
          outdated ||
          (conversations && usesGeneratedSources(questions)) ||
          deletions.some(
            ({ ids, facts }) =>
              !ids || citationsUseDeletion(citations, ids, id => facts.get(id)),
          )
        )
          throw new SavedVisitQuestionsReadError('changed_saved_questions');
        if (corrections === checked) return;
        checked = corrections;
        const stale = await readCurrentTranscriptInvalidations(input.records);
        if (rows.some(row => hasStaleVisitQuestionEvidence(stale, row)))
          throw new SavedVisitQuestionsReadError('stale_artifact');
      }
    },
    stop() {
      for (const stop of stops) stop();
    },
  };
}

/** Whether restored questions rest on a previous AI result. */
export function usesGeneratedSources(
  questions: readonly RestoredVisitQuestion[],
) {
  return questions.some(question => question.generatedArtifactContext?.length);
}
