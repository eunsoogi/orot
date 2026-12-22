import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { CapturedVisitQuestionsLinkAdmission } from '../../storage/visitQuestionsLinkBookmark';
import {
  hasConversationMemoryCommand,
  isEligibleConversationMemorySource,
} from '../../manualHistory/conversationHistoryIntent';
import { answerMemorySelection } from './conversationAnswerMemoryAdmission';
import { conversationIntentRequests } from './conversationIntent';
import type { FreshConversationHistory } from './freshConversationDialogue';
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
type ModelOwner = NonNullable<Observer['templateProposalOwner']>;

/** The user asked for a stored original: typed, or on a call that confirms
 * the exact original on screen. */
export function generatedSaveRequest(observer: Observer): boolean {
  return observer.liveSaveCurrent
    ? observer.liveSaveCurrent() && !!observer.confirmHistorySave
    : observer.inputOrigin === 'composer';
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
    observer.confirmHistorySave &&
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
    !observer.protectedLocalInput &&
    modelOwner.current() &&
    admission.scope === 'visit-questions-link' &&
    admission.isCurrent() &&
    bookmark.current(),
  );
}

/** The current typed statement can be remembered: the request is retained,
 * the save can be confirmed (or a standing approval with a terminal owner
 * replaces the confirmation), and the model that answers is still current. */
export function authoredMemoryAvailable(input: {
  data: AiFeatureLocalData;
  observer?: Observer;
  standing?: Observer['authorizeStandingAuthoredMemory'];
  terminal?: { owner: ModelOwner; runId: string };
}): boolean {
  const { data, observer, standing, terminal } = input;
  const model = observer?.expectedConversationModel;
  const proof = observer?.templateProposalOwner;
  const onDeviceOwner =
    observer?.protectedLocalInput === true &&
    isOnDeviceAppDataProvider(model?.providerId) &&
    model &&
    proof?.providerId === model.providerId &&
    proof.modelId === model.modelId
      ? proof
      : undefined;
  return Boolean(
    observer?.inputOrigin === 'composer' &&
    !observer.photoInput &&
    !observer.selectedRecordingTranscript &&
    observer.retentionRequestId &&
    observer.retentionSession &&
    (standing ? terminal : observer.confirmHistorySave) &&
    (terminal
      ? terminal.owner.current() && data.confirmAuthoredMemoryTerminal
      : model?.isCurrent || onDeviceOwner?.current()) &&
    data.saveConversationHistory,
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
    observer.confirmHistorySave &&
    input.data.openConversationArtifactStorage &&
    eligible &&
    target,
  );
}

/** Earlier user-authored statements in this conversation that can be
 * remembered: admitted durable user text, never a canned request, a memory
 * command or the current request itself. */
export function priorAuthoredCandidates(
  observer: Observer,
  history: FreshConversationHistory,
) {
  return (history.protectedAuthoredSources ?? []).filter(
    source =>
      source.id !== observer.retentionRequestId &&
      !Object.values(conversationIntentRequests).includes(source.question) &&
      !hasConversationMemoryCommand(source.question) &&
      isEligibleConversationMemorySource(source.question),
  );
}

/** An earlier statement can be remembered under the current model owner. */
export function priorAuthoredMemoryAvailable(input: {
  data: AiFeatureLocalData;
  observer: Observer;
  history: FreshConversationHistory;
}): boolean {
  const { data, observer } = input;
  const model = observer.expectedConversationModel;
  const owner = observer.templateProposalOwner;
  return Boolean(
    observer.inputOrigin === 'composer' &&
    !observer.photoInput &&
    !observer.selectedRecordingTranscript &&
    !observer.expectedVoiceSelection &&
    model &&
    owner &&
    owner.providerId === model.providerId &&
    owner.modelId === model.modelId &&
    owner.current() &&
    observer.retentionSession &&
    observer.retentionRequestId &&
    observer.confirmHistorySave &&
    data.saveConversationHistory &&
    data.recoverConversationHistoryResult &&
    priorAuthoredCandidates(observer, input.history).length,
  );
}

/** The request is retained, so a health statement in it can be saved. */
export function conversationHistoryAvailable(
  data: AiFeatureLocalData,
  observer: Observer | undefined,
): boolean {
  return Boolean(
    observer?.retentionSession &&
    observer.retentionRequestId &&
    data.saveConversationHistory,
  );
}
