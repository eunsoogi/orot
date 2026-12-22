import { isOnDeviceAppDataSelection } from '../../agent/execution/appDataModelAllowlist';
import { currentStatementReminder } from '../../manualHistory/conversationHistoryIntent';
import type { CapturedVisitQuestionsLinkAdmission } from '../../storage/visitQuestionsLinkBookmark';
import type { RagConversationObserver } from '../../ragConversation/service';
import type { ConversationSaveTargetFact } from '../../conversationTools/conversationToolRequest';
import { admittedMutationAnswerIds } from './conversationMemoryReceipts';
import {
  conversationAnswerMemoryProviderOwner,
  generatedResultOwner,
} from './conversationAnswerMemoryProviderOwner';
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
  remoteAnswerMemory?: boolean;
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
  const localModel = isOnDeviceAppDataSelection(selected);
  const runId = input.baseExecution.execution.operationRunId;
  // A cued statement binds only its exact current sentence, even if the
  // conversation still holds other targets.
  const isolated =
    observer?.inputOrigin === 'composer' &&
    Boolean(currentStatementReminder(question));
  const {
    entry,
    untargetedComposerEntry,
    authoredPossibilityFollowup,
    plainAuthoredEntry,
  } = conversationEntryLanes(input.remoteMemory, observer?.inputOrigin);
  const ordinaryModelOwner = observer?.templateProposalOwner;
  const localOwnerReady =
    ordinaryModelOwner?.providerId === selected.provider.id &&
    ordinaryModelOwner.modelId === selected.modelId &&
    ordinaryModelOwner.current();
  const allowRemoteAnswer =
    !isolated &&
    (input.remoteAnswerMemory ||
      input.remoteMemory === true ||
      plainAuthoredEntry);
  const resultOwner = generatedResultOwner(selected, observer);
  const remoteOwner =
    !localModel && allowRemoteAnswer ? resultOwner : undefined;
  const planOwner = allowRemoteAnswer
    ? conversationAnswerMemoryProviderOwner(selected, observer)
    : undefined;
  const authoredOwner =
    planOwner ??
    (!isolated && authoredPossibilityFollowup
      ? conversationAnswerMemoryProviderOwner(selected, observer)
      : undefined);
  const standingLane =
    !isolated &&
    observer?.authorizeStandingAuthoredMemory &&
    observer.inputOrigin === 'composer' &&
    !observer.protectedLocalInput &&
    !observer.expectedVoiceSelection &&
    input.remoteMemory !== false &&
    (!entry ||
      plainAuthoredEntry ||
      authoredPossibilityFollowup ||
      (localModel && untargetedComposerEntry && input.standingAuthoredNote));
  const authoredTerminal =
    authoredOwner && runId
      ? { owner: authoredOwner, runId }
      : standingLane && localModel && runId && localOwnerReady
        ? { owner: ordinaryModelOwner, runId }
        : undefined;
  const standing = standingLane
    ? {
        standing: observer.authorizeStandingAuthoredMemory,
        generalStanding: input.standingAuthoredNote,
      }
    : undefined;
  const answer = {
    data,
    observer,
    terminalRunId: runId,
    remoteOwner,
    onDeviceArchiveEligible: localModel,
    admittedAnswerIds: admittedMutationAnswerIds(history, input.registry),
  };
  const prior = Boolean(
    observer &&
    runId &&
    (!entry || untargetedComposerEntry || authoredPossibilityFollowup) &&
    priorAuthoredMemoryAvailable({ data, observer, history }),
  );
  const report = observer?.reportBookmark;
  const owned = localModel || Boolean(resultOwner);
  const reportReady = owned && reportBookmarkAvailable(observer, runId);
  const facts: Record<ConversationSaveTargetFact, unknown> = {
    'open-ended-request': !isolated,
    // OCR is not an authored statement. A bound earlier statement also
    // replaces the history save on a local turn.
    'health-history-to-save':
      !input.photo &&
      !observer?.protectedLocalInput &&
      !(prior && localModel) &&
      conversationHistoryAvailable(data, observer),
    'ordinary-memory-to-propose':
      !input.photo &&
      !observer?.protectedLocalInput &&
      !observer?.expectedVoiceSelection &&
      runId &&
      (!entry || plainAuthoredEntry || authoredPossibilityFollowup) &&
      localOwnerReady &&
      observer?.bindOrdinaryMemorySidecar &&
      observer.ordinaryMemorySidecarReady?.() !== false,
    'statement-to-remember':
      (localModel || authoredTerminal) &&
      (!standingLane || authoredTerminal) &&
      authoredMemoryAvailable({
        data,
        observer,
        standing: standing?.standing,
        terminal: authoredTerminal,
      }),
    'prior-user-statement': prior,
    'answer-to-save':
      owned &&
      (localModel || (allowRemoteAnswer && remoteOwner)) &&
      answerMemoryAvailable(answer),
    'daily-report-to-bookmark': reportReady && report?.kind === 'daily-report',
    'health-summary-to-bookmark':
      reportReady && report && report.kind !== 'daily-report',
    // A report on screen takes precedence over a possibility candidate.
    'possibility-report-to-bookmark':
      reportReady && !report && observer?.possibilityBookmark,
    'visit-questions-to-bookmark':
      owned &&
      visitQuestionsBookmarkAvailable(
        observer,
        runId,
        input.visitQuestionsLinkAdmission,
      ),
  };
  return {
    facts,
    runId,
    localModel,
    ordinaryModelOwner,
    remoteOwner,
    authoredTerminal,
    standing,
    answer,
  };
}
