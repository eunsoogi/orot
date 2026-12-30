import { isUsersOwnRequest } from '../../conversationTools/conversationToolContext';
import type { CapturedVisitQuestionsLinkAdmission } from '../../storage/visitQuestionsLinkBookmark';
import type { RagConversationObserver } from '../../ragConversation/service';
import {
  conversationToolIds as ids,
  type conversationToolDeclarations,
} from '../../conversationTools/conversationToolDeclarations';
import { admittedMutationAnswerIds } from './conversationMemoryReceipts';
import { conversationSaveOwner } from './conversationAnswerMemoryProviderOwner';
import type { ConversationEntryContext } from './conversationIntent';
import type { FreshConversationHistory } from './freshConversationDialogue';
import type { executionOptions } from './featureServiceExecution';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureLocalData } from './localData';
import type { SelectedAiResolution } from './provider';
import {
  answerMemoryAvailable,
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
  currentHistory?: () => FreshConversationHistory;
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
  const { observer, selected, data, history } = input;
  const runId = input.baseExecution.execution.operationRunId;
  // One proof for every save and every selected model.
  const owner = conversationSaveOwner(selected, observer);
  const answer = {
    data,
    observer,
    terminalRunId: runId,
    providerOwner: owner,
    get admittedAnswerIds() {
      return admittedMutationAnswerIds(
        input.currentHistory?.() ?? history,
        input.registry,
      );
    },
  };
  const own =
    isUsersOwnRequest(observer) && !observer?.selectedRecordingTranscript;
  // A call that saves a stored original carries no finalized words. The app
  // picks the original.
  const stored = observer?.liveSaveCurrent;
  const original = stored ? stored() : own;
  const report = observer?.reportBookmark;
  const reportReady = owner && reportBookmarkAvailable(observer, runId);
  const targets: Record<ConversationSaveId, unknown> = {
    // A call runs this one itself, with the words that the app transcribed.
    [ids.changes]: undefined,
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
    answer,
  };
}
