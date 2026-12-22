import { currentStatementReminder } from '../../manualHistory/conversationHistoryIntent';
import { isUsersOwnRequest } from '../../conversationTools/conversationToolContext';
import type { CapturedVisitQuestionsLinkAdmission } from '../../storage/visitQuestionsLinkBookmark';
import type { RagConversationObserver } from '../../ragConversation/service';
import type { ConversationSaveTargetFact } from '../../conversationTools/conversationToolRequest';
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

/**
 * The save lanes of one finalized text Conversation request and the facts
 * they give the shared offer builder. Every condition that decides whether
 * a save can be bound before the model runs lives here or in the save's
 * availability check, and each becomes a request fact; the mutation
 * execution then builds exactly the saves the builder offers, with the
 * owners these lanes picked. Nothing here authorizes or writes anything.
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
  const report = observer?.reportBookmark;
  const reportReady = owner && reportBookmarkAvailable(observer, runId);
  const facts: Record<ConversationSaveTargetFact, unknown> = {
    'open-ended-request': !isolated,
    // OCR is not an authored statement. An explicit remember request saves
    // its own statement, never a message picked from the history.
    'health-history-to-save':
      !input.photo &&
      !observer?.protectedLocalInput &&
      !command &&
      conversationHistoryAvailable(data, observer),
    'ordinary-memory-to-propose':
      !input.photo &&
      !observer?.protectedLocalInput &&
      !command &&
      !observer?.expectedVoiceSelection &&
      runId &&
      (!entry || plainAuthoredEntry || authoredPossibilityFollowup) &&
      owner &&
      observer?.bindOrdinaryMemorySidecar &&
      observer.ordinaryMemorySidecarReady?.() !== false,
    'statement-to-remember': authoredMemoryAvailable({
      data,
      observer,
      standing: standing.standing,
      terminal: authoredTerminal,
    }),
    'prior-user-statement': prior,
    'answer-to-save': owner && answerMemoryAvailable(answer),
    'daily-report-to-bookmark': reportReady && report?.kind === 'daily-report',
    'health-summary-to-bookmark':
      reportReady && report && report.kind !== 'daily-report',
    // A report on screen takes precedence over a possibility candidate.
    'possibility-report-to-bookmark':
      reportReady && !report && observer?.possibilityBookmark,
    'visit-questions-to-bookmark':
      owner &&
      visitQuestionsBookmarkAvailable(
        observer,
        runId,
        input.visitQuestionsLinkAdmission,
      ),
  };
  return {
    facts,
    runId,
    owner,
    authoredTerminal,
    standing,
    answer,
  };
}
