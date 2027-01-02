import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { isUsersOwnRequest } from '../../conversationTools/conversationToolContext';
import type { CapturedVisitQuestionsLinkAdmission } from '../../storage/visitQuestionsLinkBookmark';
import { answerMemorySelection } from './conversationAnswerMemoryAdmission';
import type { AiFeatureLocalData } from './localData';

/**
 * Whether a Conversation save has a current target it can bind before the
 * model runs. Each function is the one check its save tool's builder uses to
 * decide whether it can build the tool; the same function also feeds the
 * request facts (`conversationSaveTargets`), so the shared offer builder
 * decides the save and a builder never drops a tool that was offered.
 * Owners, leases, consent and protected data are still proven again when the
 * tool runs; these checks only decide what the request can offer.
 */
type Observer = RagConversationObserver;

/** The user asked for a stored original: in their own typed or spoken words, or on a call. */
export function generatedSaveRequest(observer: Observer): boolean {
  return observer.liveSaveCurrent
    ? observer.liveSaveCurrent()
    : isUsersOwnRequest(observer);
}

/** A Daily Report, health summary or possibility report on screen that
 * belongs to this retained conversation and can be confirmed. */
export function reportBookmarkAvailable(
  observer: Observer | undefined,
  runId: string | undefined,
): boolean {
  const ordinary = observer?.reportBookmark;
  const possibility = !ordinary ? observer?.possibilityBookmark : undefined;
  const bookmark = ordinary ?? possibility;
  const owner = observer?.retentionSession;
  return Boolean(
    observer &&
    bookmark?.current() &&
    owner &&
    owner.id === bookmark.lease.id &&
    owner.version === bookmark.lease.version &&
    generatedSaveRequest(observer) &&
    !observer.photoInput &&
    !observer.selectedRecordingTranscript &&
    (!possibility || runId),
  );
}

/** Visit Questions on screen with a current link admission and a current
 * model owner for this retained conversation. */
export function visitQuestionsBookmarkAvailable(
  observer: Observer | undefined,
  runId: string | undefined,
  admission: CapturedVisitQuestionsLinkAdmission | undefined,
): boolean {
  const bookmark = observer?.visitQuestionsBookmark;
  const owner = observer?.retentionSession;
  const modelOwner = observer?.templateProposalOwner;
  return Boolean(
    observer &&
    bookmark &&
    admission &&
    runId &&
    owner &&
    modelOwner &&
    owner.id === bookmark.lease.id &&
    owner.version === bookmark.lease.version &&
    generatedSaveRequest(observer) &&
    !observer.photoInput &&
    !observer.selectedRecordingTranscript &&
    modelOwner.current() &&
    admission.scope === 'visit-questions-link' &&
    admission.isCurrent() &&
    bookmark.current(),
  );
}

/** The previous completed answer (or the archived one the request carries)
 * is admitted for this request and its owner can confirm the save. */
export function answerMemoryAvailable(
  input: Parameters<typeof answerMemorySelection>[0] & {
    data: AiFeatureLocalData;
  },
): boolean {
  const { observer } = input;
  const { target, eligible } = answerMemorySelection(input);
  return Boolean(
    observer &&
    generatedSaveRequest(observer) &&
    !observer.photoInput &&
    !observer.selectedRecordingTranscript &&
    observer.retentionSession &&
    observer.retentionRequestId &&
    input.data.openConversationArtifactStorage &&
    eligible &&
    target,
  );
}
