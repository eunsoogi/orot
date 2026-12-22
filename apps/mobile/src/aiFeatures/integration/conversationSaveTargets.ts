import { currentStatementReminder } from '../../manualHistory/conversationHistoryIntent';
import { isUsersOwnRequest } from '../../conversationTools/conversationToolContext';
import type { CapturedVisitQuestionsLinkAdmission } from '../../storage/visitQuestionsLinkBookmark';
import type { RagConversationObserver } from '../../ragConversation/service';
import {
  conversationToolIds as ids,
  type conversationToolDeclarations,
} from '../../conversationTools/conversationToolDeclarations';
import { admittedMutationAnswerIds } from './conversationMemoryReceipts';
import { conversationSaveOwner } from './conversationAnswerMemoryProviderOwner';
import { conversationEntryLanes } from './conversationEntryLanes';
import type { ConversationEntryContext } from './conversationIntent';
import type { FreshConversationHistory } from './freshConversationDialogue';
import type { executionOptions } from './featureServiceExecution';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureLocalData } from './localData';
import type { SelectedAiResolution } from './provider';
import {
  answerMemoryAvailable,
  authoredMemoryAvailable,
  conversationHistoryAvailable,
  priorAuthoredMemoryAvailable,
  reportBookmarkAvailable,
  visitQuestionsBookmarkAvailable,
} from './conversationSaveAvailability';

export interface ConversationSaveRequest {
  baseExecution: ReturnType<typeof executionOptions>;
  photo?: unknown;
  selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  data: AiFeatureLocalData;
  registry: LocalEvidenceReferenceRegistry;
  observer?: RagConversationObserver;
  question: string;
  history: FreshConversationHistory;
  standingAuthoredNote?: boolean;
  visitQuestionsLinkAdmission?: CapturedVisitQuestionsLinkAdmission;
  remoteMemory?: boolean | ConversationEntryContext;
}

type Declarations = typeof conversationToolDeclarations;
export type ConversationSaveId = Extract<
  Declarations[keyof Declarations],
  { readonly kind: 'action' }
>['id'];

/**
 * The save lanes of one finalized text Conversation request and which saves
 * they can bind to a current target. Every condition that decides whether a
 * save can be bound before the model runs lives here or in the save's
 * availability check. A target never changes the tool list: a save without
 * one stays offered and answers that it has nothing to act on. Nothing here
 * authorizes or writes anything.
 */
export function conversationSaveTargets(input: ConversationSaveRequest) {
  const { observer, selected, data, question, history } = input;
  const runId = input.baseExecution.execution.operationRunId;
  // A cued statement binds only its exact current sentence, even if the
  // conversation still holds other targets.
  const isolated =
    isUsersOwnRequest(observer) && Boolean(currentStatementReminder(question));
  const {
    entry,
    untargetedComposerEntry,
    authoredPossibilityFollowup,
    plainAuthoredEntry,
  } = conversationEntryLanes(input.remoteMemory, observer?.inputOrigin);
  // One proof for every save and every selected model.
  const owner = conversationSaveOwner(selected, observer);
  // The user asked to remember something, so a statement the automatic-save
  // setting does not cover is confirmed instead of being dropped.
  const command = isolated || observer?.memoryCommand === true;
  const standingLane =
    !command &&
    observer?.authorizeStandingAuthoredMemory &&
    observer.inputOrigin === 'composer' &&
    !observer.protectedLocalInput &&
    !observer.expectedVoiceSelection &&
    input.remoteMemory !== false &&
    (!entry ||
      plainAuthoredEntry ||
      authoredPossibilityFollowup ||
      (untargetedComposerEntry && input.standingAuthoredNote));
  const authoredTerminal = owner && runId ? { owner, runId } : undefined;
  const standing = standingLane
    ? {
        standing: observer.authorizeStandingAuthoredMemory,
        generalStanding: input.standingAuthoredNote,
      }
    : { automatic: observer?.authorizeStandingAuthoredMemory };
  const answer = {
    data,
    observer,
    terminalRunId: runId,
    providerOwner: owner,
    admittedAnswerIds: admittedMutationAnswerIds(history, input.registry),
  };
  const prior = Boolean(
    observer &&
    runId &&
    owner &&
    (!entry || untargetedComposerEntry || authoredPossibilityFollowup) &&
    priorAuthoredMemoryAvailable({ data, observer, history }),
  );
  const own =
    isUsersOwnRequest(observer) && !observer?.selectedRecordingTranscript;
  // A call that saves a stored original carries no finalized words. The app
  // picks the original and the user approves it on screen.
  const stored = observer?.liveSaveCurrent;
  // A cued statement leaves no target for another save.
  const words = !stored && !isolated;
  const original =
    !isolated &&
    (stored ? stored() : own && observer?.inputOrigin === 'composer');
  const report = observer?.reportBookmark;
  const reportReady = owner && reportBookmarkAvailable(observer, runId);
  const targets: Record<ConversationSaveId, unknown> = {
    // OCR is not an authored statement. An explicit remember request saves
    // its own statement, never a message picked from the history.
    // A canned shortcut prompt may still carry a past health statement.
    [ids.statedMemory]:
      words &&
      !input.photo &&
      !observer?.protectedLocalInput &&
      !command &&
      conversationHistoryAvailable(data, observer),
    [ids.ordinaryMemory]:
      words &&
      own &&
      !input.photo &&
      !observer?.protectedLocalInput &&
      !command &&
      !observer?.expectedVoiceSelection &&
      runId &&
      (!entry || plainAuthoredEntry || authoredPossibilityFollowup) &&
      owner &&
      observer?.bindOrdinaryMemorySidecar &&
      observer.ordinaryMemorySidecarReady?.() !== false,
    [ids.currentStatement]:
      !stored &&
      own &&
      authoredMemoryAvailable({
        data,
        observer,
        standing: standing.standing,
        terminal: authoredTerminal,
      }),
    [ids.priorStatement]: words && own && prior,
    [ids.answer]: original && owner && answerMemoryAvailable(answer),
    [ids.dailyReport]:
      original && reportReady && report?.kind === 'daily-report',
    [ids.healthSummary]:
      original && reportReady && report && report.kind !== 'daily-report',
    // A report on screen takes precedence over a possibility candidate.
    [ids.possibilities]:
      original && reportReady && !report && observer?.possibilityBookmark,
    [ids.visitQuestions]:
      original &&
      owner &&
      visitQuestionsBookmarkAvailable(
        observer,
        runId,
        input.visitQuestionsLinkAdmission,
      ),
  };
  return {
    targets,
    runId,
    owner,
    authoredTerminal,
    standing,
    answer,
  };
}
