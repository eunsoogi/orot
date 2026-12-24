import type { ConversationPossibilityRollbackPort } from './conversationPossibilityRollbackPort';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationPendingMessage } from './conversationPendingMessage';
import type { DisplayMessage } from './ConversationMessage';
import type { RagConversationMessage } from './task';
import type {
  RagConversationObserver,
  RagConversationOutcome,
} from './service';
import type { ArtifactContinuation } from './artifactContinuation';
import type { createConversationSessionRetention } from './conversationSessionRetention';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { DirectPhotoSessionOptions } from './directPhotoSessionOptions';
export type ConversationSessions = ReturnType<
  typeof import('./conversationSessions').createConversationSessions
>;
export type { SourceDeletionEvent } from '../storage/localDataClearEvents';
type Retention = ReturnType<typeof createConversationSessionRetention>;
type EarlierRead = import('./conversationRetentionReadActions').EarlierRead;
export interface ConversationSessionOptions extends DirectPhotoSessionOptions {
  readonly possibilityRollback?: ConversationPossibilityRollbackPort;
  readonly retryConfirmedPhotoCleanup?: () => Promise<void>;
  readonly useProtectedPromptHistory?: boolean;
  readonly ordinaryMemory?: import('./ordinaryConversationMemoryTask').OrdinaryConversationMemoryPort;
  /** Every stored turn of every conversation, for the current one's transcript. */
  readonly readJoinedHistory?: import('./joinedHistoryDisplay').ReadJoinedHistory;
  readonly readSavedHistoryDisplay?: import('./conversationSavedHistoryDisplay').ReadSavedHistoryDisplay;
  readonly readPlainContextPage?: ReturnType<
    typeof import('../storage/plainConversationContext').createPlainConversationContextReader
  >;
  readonly restoreSessionPage?: import('./conversationHistoryPage').ReadConversationHistoryPage;
  /** Resolve the saved model and its protected conversation lease without inference. */
  readonly continuousSession?: (signal: AbortSignal) => Promise<{
    id: string;
    version: number;
    updatedAt: string;
    model: { providerId: string; modelId: string };
    selectionCurrent?: () => boolean;
  }>;
  readonly continuousReportSession?: ConversationSessionOptions['continuousSession'];
  readonly prepareSavedHistoryRetry?: import('./canonicalHistoryRetry').PrepareSavedHistoryRetry;
  /** A synchronous local owner witness, never permission to dispatch inference. */
  readonly captureWarmExecution?: (lease: {
    id: string;
    version: number;
  }) => (() => boolean) | undefined;
  /** Read-only proof of an already-admitted native ChatGPT owner, not remote eligibility. */
  readonly prepareWarmSend?: (
    lease: { readonly id: string; readonly version: number },
    signal: AbortSignal,
  ) => Promise<
    | import('./conversationWarmAdmission').WarmConversationSelectionProof
    | undefined
  >;
  /** Narrow proof for the optional routing call, not a warm or native execution lease. */
  readonly captureTemplateSelection?: (
    identity: import('./conversationTemplateOwner').TemplateSelectionIdentity,
  ) =>
    | import('./conversationWarmAdmission').WarmConversationSelectionProof
    | undefined;
  readonly restoreSteering?: (
    sessionId: string,
    requestId: string,
    signal: AbortSignal,
  ) => Promise<
    readonly import('../storage/conversationSteeringStorage').StoredSteeringInstruction[]
  >;
  readonly coldResume?: ReturnType<
    typeof import('../aiFeatures/integration/coldConversationServices').createColdConversationServices
  >;
  readonly photoPreparation?: ReturnType<
    typeof import('../aiFeatures/integration/conversationPhotoPreparation').createConversationPhotoPreparation
  >;
  readonly execution?: import('./conversationExecutionLease').ConversationExecutionAdapter;
  readonly listSessions?: import('./conversationHistoryLoader').ListConversationSessions;
  /** Saved titles of at most 50 conversations, keyed by durable id. */
  readonly readSessionTitles?: (
    sessions: readonly { readonly id: string; readonly version: number }[],
  ) => Promise<
    ReadonlyMap<
      string,
      import('../storage/conversationSessionTitles').SavedSessionTitle
    >
  >;
  readonly restoreTasks?: (
    id: string,
    signal: AbortSignal,
  ) => Promise<
    readonly import('./conversationTaskState').RetainedConversationTask[]
  >;
  readonly resolveTreatmentSource?: import('../treatmentContext/treatmentSourceLinks').ResolveTreatmentSource;
  readonly retention?: Omit<
    Retention,
    | 'reserveWarmTurn'
    | 'beginSession'
    | 'saveTaskCard'
    | 'discardUnpublished'
    | 'readExplicitPriorVoiceContext'
    | EarlierRead
    | 'readCommittedCompletion'
    | 'adoptTurn'
    | 'releaseAdoptedTurn'
    | 'prepareInitialPossibilityHide'
    | 'readmitExactPossibilityRollback'
    | 'attachListed'
  > &
    Partial<
      Pick<
        Retention,
        | 'reserveWarmTurn'
        | 'beginSession'
        | 'saveTaskCard'
        | 'discardUnpublished'
        | 'readExplicitPriorVoiceContext'
        | EarlierRead
        | 'readCommittedCompletion'
        | 'adoptTurn'
        | 'releaseAdoptedTurn'
        | 'prepareInitialPossibilityHide'
        | 'readmitExactPossibilityRollback'
        | 'attachListed'
      >
    >;
  readonly restoreSession?: (
    id: string,
    signal: AbortSignal,
  ) => Promise<
    readonly {
      question: string;
      submittedInput?: import('./conversationSubmittedInput').ConversationSubmittedInput;
      delivery?: import('./conversationMessageDelivery').ConversationMessageDelivery;
      answer: string;
      preview?: string;
      interrupted?: true;
      coldResume?: { readonly attempt: number };
      interruptionReason?: import('./conversationExecutionLease').ConversationRecoveryReason;
      citations: readonly EvidenceReference[];
      healthSources?: import('./conversationHealthDeletion').HealthSourceDependencies;
      completion?: 'complete' | 'partial';
      entryIntent?: 'possibilities';
      dailyReport?: NonNullable<ConversationEntryContext['dailyReport']>;
      dailyReportSections?: readonly import('./dailyReportSectionLayout').DailyReportSectionDisplay[];
      toolMessageId?: string;
      toolEvents?: readonly import('@orot/agent-runtime').ConversationToolEvent[];
      healthSummary?: import('./healthSummary').HealthSummaryResult | null;
      visitQuestions?: import('./conversationVisitQuestions').ConversationVisitQuestions;
      visitQuestionsUnavailable?: boolean;
    }[]
  >;
}
export type DeletedConversation = {
  session: ConversationSession;
  index: number;
  previous?: DeletedConversation | null;
  handle?: { id: string; version: number | null } | null;
};
export interface ConversationSnapshot {
  readonly activeId: number;
  readonly sessions: readonly ConversationSession[];
  readonly deleted: DeletedConversation | null;
}

/** An in-flight write must settle before cancellation determines the visible result. */
export type PendingTurn = {
  readonly localFileDraft?: Readonly<{
    text: string;
    editRevision: number;
    attachedFile?: import('./conversationAttachedFile').ConversationAttachedFile;
  }>;
  readonly question: string;
  readonly userMessageId: number;
  readonly inputOrigin?: RagConversationObserver['inputOrigin'];
  readonly restorePromptToComposer: boolean;
  saving: boolean;
  committed: boolean;
  readonly liveFinalResponseId?: number;
  readonly coldResponseId?: number;
  coldStopping?: boolean;
  readonly stopCold?: () => void;
};
export type ConversationSender = (
  question: string,
  history: readonly RagConversationMessage[],
  signal?: AbortSignal,
  observer?: RagConversationObserver,
) => Promise<RagConversationOutcome>;

/** Memory-only conversation state keeps drafts and request activity scoped to one session. */
export interface ConversationSession {
  readonly steeringAvailable?: boolean;
  readonly steeringDeliveryMode?: 'live' | 'boundary' | 'limit_reached';
  readonly steeringError?: boolean;
  readonly steeringSubmitting?: boolean;
  readonly steeringInstructions?: readonly import('../storage/conversationSteeringStorage').StoredSteeringInstruction[];
  /** Live safe-checkpoint continuation; never reconstructed as a new send after restart. */
  readonly continueWorkflow?: () => void;
  readonly id: number;
  readonly requestActivity?:
    import('./conversationActivity').ConversationActivitySnapshot | null;
  readonly title: string;
  readonly createdAt: string;
  readonly draft: string;
  readonly draftEditRevision?: number;
  readonly messages: readonly DisplayMessage[];
  /** Dismissal affects only the live Overview overlay, never transcript storage. */
  readonly dismissedOverviewPlainFinalId?: number;
  /** Current display-only turns are never read by inference, tools or Memory. */
  readonly currentDisplayMessages?: readonly DisplayMessage[];
  /** Current live photo request after native transport admission, never restored. */
  readonly directPhotoActivityId?: number;
  readonly pendingMessage: ConversationPendingMessage | null;
  readonly busy: boolean;
  readonly preparingSend?: boolean;
  /** Display only until the exact choice becomes an owned outgoing request. */
  readonly preparingQuickChoice?: import('./conversationQuickChoicePreview').PreparingQuickChoice;
  readonly leaseRefreshRequired?: boolean;
  readonly error: string;
  readonly errorSurface?: 'composerPreflight' | 'lookupRetry';
  readonly unsavedCount?: number;
  readonly unsavedOverviewPossibilityTurnId?: string;
  readonly retryingSave?: boolean;
  readonly restoreFailed?: boolean;
  readonly historyRetryPending?: boolean;
  readonly restoring?: boolean;
  /** A saved conversation listed in History; it restores only once active. */
  readonly listed?: { readonly id: string; readonly version: number };
  readonly savedHistoryDisplay?: readonly import('./conversationSavedHistoryDisplay').SavedHistoryDisplayItem[];
  /** Stored order of the loaded history, with the rows of earlier conversations. */
  readonly joinedHistory?: readonly import('./joinedHistoryDisplay').JoinedHistoryItem[];
  readonly historyHasMore?: boolean;
  readonly historyLoading?: boolean;
  readonly historyLoadFailed?: boolean;
  readonly modelSelectionPending?: boolean;
  readonly modelSelectionAdmissionRevision?: number;
  readonly modelSelectionKeepsDisplay?: boolean;
  readonly modelSelectionFailed?: boolean;
  readonly deletionError?: string;
  readonly quarantined?: boolean;
  readonly possibilityRollbackStamp?: Readonly<{
    artifactId: string;
    createdAt: string;
  }>;
  readonly restoreAfterRetry?: boolean;
  readonly artifactContinuation?: ArtifactContinuation | null;
  readonly entryIntent?: 'possibilities';
  readonly entryPrompt?: string;
  readonly dailyReport?: NonNullable<ConversationEntryContext['dailyReport']>;
  readonly taskCards?: readonly import('./conversationTaskState').RetainedConversationTask[];
}

export type BindConversationSender = (
  sender: ConversationSender,
  warm?: import('./conversationWarmAdmission').WarmConversationPreparation,
) => ConversationSender;
