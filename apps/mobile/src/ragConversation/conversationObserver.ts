import type { ConversationCheckpointPauseReason } from './conversationCheckpointInterruption';
import type { MultiAgentInvocation } from '@orot/agent-runtime';
import type { ArtifactContinuation } from './artifactContinuation';
import type {
  ConversationRetentionCandidate,
  PrepareConversationRetention,
} from './conversationRetention';

export type SelectedMaterialIdentity = Readonly<{
  sourceId: string;
  revision: string;
  view?: 'selected_health_pattern';
  type:
    | 'daily_report'
    | 'conversation_turn'
    | 'symptom_summary'
    | 'disease_possibilities';
}>;
/** Progress, scoped continuation and local retention callbacks for a conversation turn. */
export type RagConversationObserver = Pick<
  MultiAgentInvocation,
  | 'onApprovalWait'
  | 'onProgress'
  | 'onTaskStreamEvent'
  | 'onToolEvent'
  | 'beforeTaskStream'
  | 'beforeTaskInputChange'
> & {
  /** Only actual request-scoped provider results; local dispatch/progress is not acknowledgement. */
  readonly onProviderReceipt?: (
    receipt: import('../aiFeatures/integration/conversationReceiptProvider').ConversationProviderReceipt,
  ) => void;
  /** Only the completed, separately reviewed opening producer owns this durable display port. */
  readonly onReviewedOpening?: (
    opening: import('../storage/conversationReviewedOpeningStorage').ReviewedOpening & {
      readonly presentation?: 'card';
    },
    signal: AbortSignal,
  ) => Promise<boolean>;
  readonly onSteeringReady?: (
    store: NonNullable<
      import('@orot/agent-runtime').WorkflowOperationJournal['steering']
    >,
  ) => void;
  readonly openWorkflowContinuation?: (
    identity: import('../storage/conversationWorkflowContinuationIdentity').ConversationContinuationIdentity,
    reconstruct?: import('../storage/conversationContinuationCapture').ConversationColdReconstruction,
  ) => Promise<
    import('./conversationWorkflowContinuation').ConversationWorkflowContinuation['persisted']
  >;
  /** Asked right before each request to the model, on every route. False: the
   * chosen model changed, so the first request must not leave. */
  readonly beforeModelRequest?: () => boolean;
  /** Status-only provider observation starts inside authorized, current model invocation. */
  readonly onProviderExecution?: (
    signal?: AbortSignal,
  ) => (() => void) | undefined;
  readonly backgroundStatusForLease?: () => ConversationGraphBackgroundStatus;
  readonly onBackgroundTool?: NonNullable<MultiAgentInvocation['onToolEvent']>;
  readonly onAcceptedSearch?: NonNullable<
    import('@orot/agent-runtime').MultiAgentWorkflowOptions['onAcceptedSearch']
  >;
  /** Owned pause/continue controls never submit a new question. */
  readonly onWorkflowPauseController?: (requestPause: () => void) => void;
  /** Resolves to true when the app is back and an open, unsaved decision may go on. */
  readonly onDecisionKeptOpen?: () => Promise<boolean>;
  /** Holds the request lease across an approved save's departure/lock wait and commit proof. */
  readonly onApprovedSave?: () =>
    import('./carryOutApprovedSave').ApprovedSaveLeaseHost | undefined;
  readonly onWorkflowPaused?: (
    reason?: ConversationCheckpointPauseReason,
  ) => Promise<boolean>;
  readonly onExecutionState?: (state: 'working' | 'local' | 'decision') => void;
  /** Confirm an ambiguous model-selected user statement locally; never authorizes provider transfer. */
  readonly confirmHistorySave?: (
    text: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
  /** Opt-in is from the composer dispatch, never inferred from typed route or model output. */
  /** Exact standing local enrollment for a fresh human composer, not model policy. */
  readonly authorizeStandingAuthoredMemory?: (
    statement: string,
    signal: AbortSignal,
  ) => Promise<
    | import('../storage/standingAuthoredMemoryApproval').StandingAuthoredMemoryApproval
    | undefined
  >;
  /** Pre-dispatch capability advertisement only; the protected writer separately rechecks. */
  readonly hasStandingAuthoredNote?: (
    allowMixedLocalNote?: boolean,
  ) => Promise<boolean>;
  readonly bindOrdinaryMemorySidecar?: (
    operationRunId: string,
    owner: NonNullable<RagConversationObserver['templateProposalOwner']>,
  ) => import('@orot/agent-runtime').LocalActionTool | undefined;
  /** Whether this send still has its model, account and conversation, also when it started while
   * the app was away. Its memory is saved only while this is true. */
  readonly onOrdinaryMemoryModel?: (sameOwner: () => boolean) => void;
  /** Whether `bindOrdinaryMemorySidecar` can bind now, without binding. */
  readonly ordinaryMemorySidecarReady?: () => boolean;
  /** Exact durable text request and its actual native continued grant; scope grants no model or source authority. */
  readonly continuedText?: { current(): boolean; confirm(): Promise<boolean> };
  readonly inputOrigin?: 'composer' | 'shortcut';
  /** A voice turn: the request is the app's transcript of what the user said. */
  readonly spokenRequest?: true;
  /** Private live Overview capability; null means the card has no settled selection. Never persisted. */
  readonly overviewVisitSelection?:
    | import('../routes/overview/overviewVisitSelection').OverviewVisitSelection
    | null;
  readonly possibilityReceipt?: import('./composerOverviewPossibilityReceipt').ComposerOverviewPossibilityReceipt;
  readonly preparedVisitReceipt?: import('../aiFeatures/integration/prepareOwnedVisitQuestionFact').PreparedVisitReceipt;
  readonly reportBookmark?: import('./semanticReportBookmarkSender').BoundReportBookmark;
  readonly possibilityBookmark?: import('./semanticReportBookmarkSender').BoundPossibilityBookmark;
  readonly visitQuestionsBookmark?: import('./semanticReportBookmarkSender').BoundVisitQuestionsBookmark;
  /** A typed request to remember something. The same steps serve every
   * selected model, and only a stored save may be reported as saved. */
  readonly memoryCommand?: true;
  /** Exact live composer capability to ask the selected model for a presentation hint. */
  readonly modelTemplateAdmission?: {
    /** Voice may re-enter this router only after releasing its exact failed report entry. */
    readonly releasedVoiceReport?: true;
    readonly current: () => boolean;
    readonly retainedRouteCurrent?: () => boolean;
    readonly today: import('@orot/domain').DailyReportIdentity | null;
    /** Local only; the model never receives this appointment ID. */
    readonly visitFollowup?: { readonly appointmentId: string };
    readonly prepareVisit?: import('./ConversationScreenProps').ConversationScreenProps['prepareVisitQuestions'];
  };
  /** Runtime-only admission captured from the current Pattern Finder route, never restored from chat history. */
  readonly healthPatternComposerTurn?: import('./healthPatternComposerTurn').HealthPatternComposerTurn;
  readonly templateProposalOwner?: import('./conversationTemplateOwner').ConversationTemplateOwner;
  readonly preparedTemplateOpening?: import('./conversationTemplateOwner').PreparedTemplateOpening;
  /** A model-only routing stage already used this send's optional opening budget. */
  readonly suppressContextualOpening?: true;
  /** Local-only storage permission; available only to the live request owner. */
  readonly admitDailyReportMemory?: import('./conversationDailyReportMemoryJobs').DailyReportMemoryObserver;
  /** Local, turn-owned selection from an explicit attachment action; never populated by model input or persisted. */
  readonly selectedMaterial?: {
    readonly signal: AbortSignal;
    isCurrent(): boolean;
    holdRevision: import('../aiFeatures/integration/recordingRevisionHold').HoldRecordingRevision;
    identity(): SelectedMaterialIdentity;
    read(): Promise<
      (SelectedMaterialIdentity & { content: string }) | undefined
    >;
    confirm(
      recipient: import('../aiFeatures/integration/recordingSelectionRecipient').RecordingRecipient,
      signal: AbortSignal,
    ): Promise<boolean>;
  };
  /** Exactly the rows a person ticked in the picker, each pinned to its content. */
  readonly selectedHealthRecords?: Pick<
    NonNullable<RagConversationObserver['selectedMaterial']>,
    'signal' | 'isCurrent' | 'holdRevision' | 'confirm'
  > & {
    readonly records: readonly import('../healthEvidence/selectedHealthRecords').SelectedHealthRecord[];
  };
  readonly selectedLocalFile?: import('./conversationFileTurnTypes').SelectedConversationFile;
  readonly selectedRecordingTranscript?: {
    readonly confirm?: NonNullable<
      RagConversationObserver['selectedMaterial']
    >['confirm'];
    /** Live picker selection only. Recheck at each protected provider handoff. */
    readonly holdRevision?: import('../aiFeatures/integration/recordingRevisionHold').HoldRecordingRevision;
    readonly sourceId: string;
    readonly signal: AbortSignal;
    readonly isCurrent: () => boolean;
  };
  readonly conversationScope?: string;
  readonly retentionSession?: { readonly id: string; readonly version: number };
  /** The checkpoint and explicit photo consent are owned by this specific turn. */
  /** Fresh decision surface for a protected cold photo; no saved grant is accepted. */
  readonly confirmPhotoResume?: NonNullable<
    RagConversationObserver['photoInput']
  >['confirm'];
  readonly photoInput?: {
    readonly submitted: import('./conversationSubmittedInput').ConversationSubmittedInput;
    readonly stagingGeneration: number;
    readonly previewData?: string;
    readonly settleUnsent?: () => Promise<void>;
    readonly confirm: (
      details: {
        readonly providerName: string;
        readonly modelId: string;
        readonly recipient: string;
        readonly remoteProcessing: boolean;
      },
      signal: AbortSignal,
    ) => Promise<boolean>;
  };
  /** Durable request identity, distinct from a transient UI response number. */
  readonly retentionRequestId?: string;
  readonly retentionRequestCreatedAt?: string;
  /** The continuous session binds dispatch to its already selected model, without granting consent. */
  readonly expectedConversationModel?: {
    readonly providerId: string;
    readonly modelId: string;
    /** Warm local preparation never bypasses the late selection/credential guard. */
    readonly isCurrent?: () => boolean;
    readonly isDurablyCurrent?: () => Promise<boolean>;
  };
  /** Issued only while a call saves one stored original after its on-screen approval. */
  readonly liveSaveCurrent?: () => boolean;
  /** Voice binds its transcript to the exact selection approved before capture. */
  readonly expectedVoiceSelection?: {
    readonly providerId: string;
    readonly modelId: string;
  };
  /** Local exact archived last answer; null explicitly denies older history fallback. */
  readonly archivedAnswerMemoryTarget?:
    | import('./archivedConversationAnswerTarget').ArchivedConversationAnswerTarget
    | null;
  readonly retainedHistory?: readonly {
    readonly id: string;
    readonly question: string;
  }[];
  /** Call-end markers in this conversation that have saved captions. */
  readonly retainedVoiceCallIds?: readonly string[];
  readonly artifactContinuation?: ArtifactContinuation | null;
  readonly onArtifactContinuation?: (
    value: ArtifactContinuation | null,
  ) => void;
  /** Resolution means the atomic retention commit won even if cancellation arrived afterward. */
  readonly onRetentionCandidate?: (
    candidate: ConversationRetentionCandidate,
    signal: AbortSignal,
  ) => Promise<void>;
  /** Receives a closed local terminal result; no model prose or source payload is saved. */
  readonly onLocalVisitClarification?: (signal: AbortSignal) => Promise<void>;
  readonly onRetentionFailure?: (
    retryPreparation?: PrepareConversationRetention,
  ) => void;
  /** Private preview preparation is separate from validated answer retention. */
  readonly onPreviewBoundary?: () => Promise<number>;
  readonly onPreviewPrepared?: (
    boundary: number,
    template: {
      providerId: string;
      modelId: string;
      sources: readonly import('../conversationTools/conversationArtifactSources').ConversationArtifactSource[];
    },
  ) => Promise<void>;
};

export type ConversationGraphBackgroundStatus = Pick<
  RagConversationObserver,
  'onProviderExecution' | 'onBackgroundTool' | 'onAcceptedSearch'
>;
