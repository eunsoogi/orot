import {
  rememberRoutedPossibilityPhotos,
  routedPossibilityPhotos,
} from './routedPossibilityPhotoAttestation';
import { appendConversationAppNotice } from '../../ragConversation/conversationA2UIAppNotices';
import { t } from '../../i18n';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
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
  skipPublicSearchNotice?: boolean;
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
            ? t('externalMedicalEvidence.publicSearchKeyUnavailable')
            : publicSearchNotice(input.publicSearch.status),
        )
      : input.outcome;
  // A deliberate app-written notice may clone the already accepted answer.
  // Only the exact pre-annotation object can transfer its local receipt.
  const photos = routedPossibilityPhotos(input.outcome);
  if (photos && annotated !== input.outcome)
    rememberRoutedPossibilityPhotos(annotated, photos);
  const finished = await input.retention.finish(annotated);
  if (input.signal.aborted && !finished.retained)
    return { status: 'failure', kind: 'cancelled' };
  if (
    input.continuation &&
    finished.outcome.status === 'answer' &&
    finished.outcome.citations.some(
      citation => citation.sourceKind === 'generated_artifact',
    )
  )
    return {
      ...finished.outcome,
      answer: `${finished.outcome.answer}\n\n${t('ragConversation.conversation.continuationAvailable')}`,
    };
  return finished.outcome;
}
