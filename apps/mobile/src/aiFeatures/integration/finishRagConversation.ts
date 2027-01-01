import {
  rememberRoutedPossibilityPhotos,
  routedPossibilityPhotos,
} from './routedPossibilityPhotoAttestation';
import { appendConversationAppNotice } from '../../ragConversation/conversationA2UIAppNotices';
import {
  answerNotice,
  withAnswerNotice,
} from '../../ragConversation/answerNotices';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import type { EvidenceRefusal } from './evidenceRefusal';
import type { createConversationRetentionBridge } from './conversationRetentionBridge';
import {
  publicSearchNotice,
  type DefaultPublicSearchResult,
} from './defaultPublicSearch';

/** Preserve the displayed limitations with the validated retained answer. */
export async function finishRagConversation(input: {
  outcome: RagConversationOutcome;
  publicSearch: (
    | DefaultPublicSearchResult
    | {
        readonly status:
          DefaultPublicSearchResult['status'] | 'later_unavailable';
      }
  ) & { readonly keySearchUnavailable?: boolean };
  retention: ReturnType<typeof createConversationRetentionBridge>;
  signal: AbortSignal;
  continuation: boolean;
  reportIsCurrent?: () => Promise<boolean>;
  /** Tells changed records from records that could not be read. */
  evidenceRefusal?: Pick<EvidenceRefusal, 'cause'>;
  skipPublicSearchNotice?: boolean;
  /** A saved answer that keeps no source has nothing that can go stale. */
  keepRetained?: boolean;
}): Promise<RagConversationOutcome> {
  const annotated =
    input.outcome.status === 'answer' &&
    !input.outcome.committedAnswerMemory &&
    !input.outcome.alreadySavedAnswerMemory &&
    !input.skipPublicSearchNotice &&
    input.publicSearch.status !== 'success'
      ? appendConversationAppNotice(
          input.outcome,
          input.publicSearch.status === 'unavailable' &&
            input.publicSearch.keySearchUnavailable
            ? answerNotice('externalMedicalEvidence.publicSearchKeyUnavailable')
            : publicSearchNotice(input.publicSearch.status),
        )
      : input.outcome;
  // A deliberate app-written notice may clone the already accepted answer.
  // Only the exact pre-annotation object can transfer its local receipt.
  const photos = routedPossibilityPhotos(input.outcome);
  if (photos && annotated !== input.outcome)
    rememberRoutedPossibilityPhotos(annotated, photos);
  const finished = await input.retention.finish(annotated);
  // Retention can await a transaction after the workflow's last report check.
  const reportCurrent = !input.signal.aborted
    ? await input.reportIsCurrent?.().catch(error => {
        // A cancelled read cannot undo an answer whose storage transaction won.
        if (input.signal.aborted) return false;
        throw error;
      })
    : undefined;
  if (input.signal.aborted && !finished.retained)
    return { status: 'failure', kind: 'cancelled' };
  if (
    reportCurrent === false &&
    !input.signal.aborted &&
    !(input.keepRetained && finished.retained)
  )
    return {
      status: 'failure',
      kind:
        (await input.evidenceRefusal?.cause()) === 'unreadable'
          ? 'retrieval_failed'
          : 'stale_evidence',
    };
  if (
    input.continuation &&
    finished.outcome.status === 'answer' &&
    finished.outcome.citations.some(
      citation => citation.sourceKind === 'generated_artifact',
    )
  )
    return {
      ...finished.outcome,
      answer: withAnswerNotice(
        finished.outcome.answer,
        answerNotice('ragConversation.conversation.continuationAvailable'),
      ),
    };
  return finished.outcome;
}
