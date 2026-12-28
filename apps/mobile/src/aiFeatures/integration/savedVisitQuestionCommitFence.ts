import type { VisitQuestion } from '@orot/domain';
import {
  visitRecordsOutlivedSource,
  type RecordRepository,
} from '@orot/storage';
import {
  hasStaleVisitQuestionEvidence,
  readCurrentTranscriptInvalidations,
} from './transcriptInvalidations';
import { subscribeReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';
import { subscribeCommittedTranscriptCorrection } from '../../storage/transcriptCorrectionVisibility';
import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';
import {
  subscribeVisitQuestionRemovals,
  visitQuestionRemovalsSettled,
} from '../../storage/visitQuestionRemovalLog';
import { listQuestionsOnDeletedRecord } from '../../storage/restsOnDeletedRecord';
import { restsOnEditedSource } from '../../storage/visitGeneratedSourcePolicy';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

/** Fence one saved-list read with commit events instead of re-reading. Every
 * committed change that can alter the list announces itself after its
 * commit: a reviewed-question save for this visit or a local data clear
 * outdates the read; a commit that removed one of the read question rows (by
 * any source's storage rule) outdates it. A source deletion that removed no
 * question row cannot change what is shown, since display reads no source;
 * hiding or restoring a conversation outdates a read that restored a
 * previous AI result from it (any conversation when the event names none).
 * A transcript correction changes no saved text; only a read that needs
 * current evidence checks it against the read's transcript evidence. With no
 * such event the single snapshot is published without a second read. */
export function fenceSavedVisitQuestionRead(appointmentId: string) {
  let outdated = false;
  let corrections = 0;
  const removed = new Set<string>();
  const conversations: (string | undefined)[] = [];
  const outdate = () => {
    outdated = true;
  };
  const stops = [
    subscribeReviewedQuestionCommit(appointmentId, outdate),
    subscribeLocalDataClear(outdate),
    subscribeVisitQuestionRemovals(ids =>
      ids ? ids.forEach(id => removed.add(id)) : outdate(),
    ),
    subscribeCommittedTranscriptCorrection(() => {
      corrections++;
    }),
    subscribeConversationVisibility(session => conversations.push(session)),
  ];
  return {
    /** Judge every event seen during one restored read, including those
     * that arrive while this check waits. Transcript invalidations are read
     * again only after a committed correction, and again if another one
     * commits meanwhile. */
    async assertCurrent(
      input: {
        readonly records: RecordRepository;
        readonly currentEvidenceOnly?: true;
      },
      rows: readonly VisitQuestion[],
      sessions: ReadonlySet<string>,
    ) {
      let checked = 0;
      for (;;) {
        // Removals announced so far are published before they are judged.
        const settled = visitQuestionRemovalsSettled();
        await settled;
        if (settled !== visitQuestionRemovalsSettled()) continue;
        if (
          outdated ||
          rows.some(row => removed.has(row.id)) ||
          conversations.some(session => touchesSessions(sessions, session))
        )
          throw new SavedVisitQuestionsReadError('changed_saved_questions');
        if (!input.currentEvidenceOnly || corrections === checked) return;
        checked = corrections;
        await assertCurrentTranscript(input.records, rows);
      }
    },
    stop() {
      for (const stop of stops) stop();
    },
  };
}

/** Reject questions that rest on a transcript or an earlier AI result whose
 * source was corrected after they were saved, or on a deleted source. */
export async function assertCurrentEvidence(
  records: RecordRepository,
  rows: readonly VisitQuestion[],
) {
  await assertCurrentTranscript(records, rows);
  if (await restsOnDeletedSource(records, rows))
    throw new SavedVisitQuestionsReadError('missing_citation_source');
  const sources = rows.flatMap(row => row.generatedArtifactSources ?? []);
  if (
    sources.length &&
    (await records.transaction(async (_writer, tx) =>
      Boolean(tx && (await restsOnEditedSource(tx, sources))),
    ))
  )
    throw new SavedVisitQuestionsReadError('changed_generated_source');
}

const restsOnDeletedSource = (
  records: RecordRepository,
  rows: readonly VisitQuestion[],
) =>
  records.transaction(
    async (_writer, tx) =>
      Boolean(tx) &&
      ((
        await visitRecordsOutlivedSource(
          tx!,
          'visit_question',
          rows.map(row => row.id),
        )
      ).size > 0 ||
        (await listQuestionsOnDeletedRecord(tx!, rows)).size > 0),
  );

async function assertCurrentTranscript(
  records: RecordRepository,
  rows: readonly Pick<VisitQuestion, 'id' | 'evidenceSpanIds'>[],
) {
  const stale = await readCurrentTranscriptInvalidations(records);
  if (rows.some(row => hasStaleVisitQuestionEvidence(stale, row)))
    throw new SavedVisitQuestionsReadError('stale_artifact');
}

/** Whether a conversation hide or restore (of `session`, or of any
 * conversation when it is undefined) can change results read from these
 * conversations. */
export function touchesSessions(
  sessions: Iterable<string>,
  session: string | undefined,
) {
  for (const read of sessions)
    if (session === undefined || read === session) return true;
  return false;
}
