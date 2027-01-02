import type { RagConversationMessage } from './task';
import type { EvidenceReference } from '@orot/agent-runtime';

/** Display-only view of a turn; retained identity controls all durable source actions. */
export interface DisplayMessage extends RagConversationMessage {
  /** Display-only origin marker; never a provider-history or persistence permission. */
  readonly savedHistoryDisplayOnly?: true;
  /** Read from an earlier stored conversation. It can only be read. */
  readonly earlierConversation?: import('./joinedHistoryDisplay').StoredConversationLease;
  /** Interrupted in that conversation at a point where it can continue. */
  readonly earlierRequest?: import('./earlierContinuation').EarlierRequest;
  /** A place in the timeline that holds no message. */
  readonly timelineMark?: import('./joinedHistoryDisplay').TimelineMark;
  /** Live plain final reply eligible for the Overview overlay. Never persisted. */
  readonly overviewPlainFinal?: true;
  /** Cold affordance only. No candidates, citations or save authority cross this path. */
  readonly archivedVisitBookmark?: import('../storage/archivedVisitBookmarkIdentity').ArchivedVisitBookmarkMarker;
  /** Rendering marker for an already admitted saved Possibility artifact. */
  readonly committedPossibilityOriginal?: true;
  readonly committedPossibilityCreatedAt?: string;
  readonly committedOverviewPossibilityCreatedAt?: string;
  readonly savedPossibilityNarrative?: true;
  /** The owned completed typed request retained dialogue, not a generated report. */
  readonly possibilityConversationOnly?: true;
  /** App-owned terminal clarification and its question are for display only. */
  readonly localClarification?: true;
  /** A retained photo reply is prose, never an actionable report or image. */
  readonly directPhotoReply?: true;
  /** Live display-only identity: never include either photo message in provider history. */
  readonly directPhotoTurnId?: string;
  readonly archivedDirectPhotoId?: string;
  /** A live display-only row may ask the protected archive after publication settles. */
  readonly directPhotoStorageSettled?: true;
  readonly directPhotoStorageUnconfirmed?: true;
  readonly archivedCitationTarget?: import('./useArchivedCitationOpen').ArchivedCitationTarget;
  readonly savedCitations?: readonly import('./savedArchivedCitations').SavedArchivedCitation[];
  /** Display-only distinct stored sources behind savedCitations. */
  readonly savedCitationSourceCount?: number;
  /** Original accepted reply instant; omitted for legacy messages without one. */
  readonly answerCreatedAt?: string;
  readonly restoredHistory?: true;
  /** Part of a saved question that was continued, drawn at its saved row. */
  readonly continuedInPlace?: true;
  readonly voiceTimelineOrder?: {
    readonly createdAt: string;
    readonly id: string;
  };
  /** Local source-unavailable notice; never model context or a recoverable draft. */
  readonly historyUnavailable?: true;
  /** Stored or interrupted failed answer-save notice; never a bookmark target. */
  readonly unsavedAnswerMemory?: true;
  readonly delivery?: import('./conversationMessageDelivery').ConversationMessageDelivery;
  readonly deliveryPending?: boolean;
  readonly localFilePrompt?: true;
  /** The file a saved question was about, on both of its rows. Display only. */
  readonly attachedFile?: import('./conversationAttachedFile').ConversationAttachedFile;
  /** Render-only quick-choice queue state; never a receipt or stored turn. */
  readonly localChoicePending?: true;
  readonly steeringInstructions?: readonly import('../storage/conversationSteeringStorage').StoredSteeringInstruction[];
  readonly submittedInput?: import('./conversationSubmittedInput').ConversationSubmittedInput;
  readonly photoAttached?: boolean;
  /** Mounted presentation only. Never enter canonical context or saved history. */
  readonly directPhotoPreviewData?: string;
  readonly directPhotoPreviewGroup?: readonly string[];
  readonly id: number;
  readonly dailyReport?: NonNullable<
    import('../aiFeatures/integration/conversationIntent').ConversationEntryContext['dailyReport']
  >;
  /** Display-only section layout saved with a Daily Summary answer. */
  readonly dailyReportSections?: readonly import('./dailyReportSectionLayout').DailyReportSectionDisplay[];
  /** Run-local source readers must never fall back to another request's aliases. */
  readonly sourceOwner?: import('../aiFeatures/integration/coldConversationSourceResolvers').ColdConversationSourceOwner;
  readonly localClaimPassages?: readonly import('./localEvidenceClaims').LocalClaimPassage[];
  readonly citations?: readonly EvidenceReference[];
  /** Live completed answer only. The retained reply and Copy still use content. */
  readonly a2uiPresentation?: import('./conversationA2UI').ConversationA2UINode;
  /** Only the protected, owning archive display reader can supply this. */
  readonly archivedA2UIPresentation?: import('./conversationA2UI').ConversationA2UINode;
  readonly healthSources?: import('./conversationHealthDeletion').HealthSourceDependencies;
  /** Reviewed early reply, separate from validated answer text and provider history. */
  readonly initialResponse?: {
    readonly callId: string;
    readonly text: string;
    readonly source?: 'receipt';
    /** Live layout metadata from an independently reviewed opening, never persisted. */
    readonly presentation?: 'card';
  };
  /** Only deduplicates the identical archived opening; grants no durable actions. */
  readonly rejectedOpeningTurnId?: string;
  /** Unverified, request-local outputs before live steering; never provider history. */
  readonly previousOutputs?: readonly string[];
  readonly activity?: string;
  readonly streaming?: boolean;
  readonly layoutSkeleton?: import('@orot/agent-runtime').ConversationLayoutSkeleton;
  readonly incomplete?: boolean;
  readonly coldResume?: { readonly attempt: number };
  readonly interruptionReason?: import('./conversationExecutionLease').ConversationRecoveryReason;
  readonly completion?: 'complete' | 'partial';
  readonly toolMessageId?: string;
  /** Only committed turns may be used as durable conversation history. */
  readonly retainedTurnId?: string;
  readonly toolEvents?: readonly import('@orot/agent-runtime').ConversationToolEvent[];
  /** Display-only compared values from an exact completed archived turn. */
  readonly healthPatternResult?: true;
  readonly healthPattern?: import('../storage/savedHealthPattern').SavedHealthPattern;
  /** A summary saved before Health Record Summary was removed; read only. */
  readonly healthSummary?: import('./healthSummary').HealthSummaryResult | null;
  readonly visitQuestions?: import('./conversationVisitQuestions').ConversationVisitQuestions;
  readonly visitQuestionsUnavailable?: boolean;
  /** Failed prompts stay visible when the user has already drafted a different question. */
  readonly failed?: boolean;
}
