import type { StoredPossibilityOriginal } from '../conversationTools/possibilityOriginalReceipt';
import type { ArchivedConversationWeightedCardsLayout } from './archivedConversationWeightedCards';
import type { ArchivedConversationRichTextLayout } from './archivedConversationRichTextLayout';
import type { ArchivedPairedDetailsLayout } from './archivedPairedDetailsLayout';
import type { ArchivedA2UILayout } from './conversationA2UIArchive';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ConversationArtifactSource } from '../conversationTools/conversationArtifactSources';
import type { HealthSummaryReference } from './healthSummary';

/** Immutable same-session context identity; never a model-visible reference. */
export type HistoricalDialogueParent = {
  readonly id: string;
  readonly createdAt: string;
};

/** Private candidate: persistent identities remain on-device and never enter a model request. */
export interface ConversationRetentionCandidate {
  readonly mediaCurrent?: () => boolean;
  readonly question: string;
  readonly submittedInput?: import('./conversationSubmittedInput').ConversationSubmittedInput;
  readonly answer: string;
  /** Set only for a file question. The file itself is never a source here. */
  readonly attachedFile?: import('./conversationAttachedFile').ConversationAttachedFile;
  readonly possibilityOriginal?: StoredPossibilityOriginal;
  /** A current typed request saved a Conversation reply, not a report. */
  readonly possibilityConversationOnly?: true;
  readonly possibilityOverviewOriginal?: import('../conversationTools/overviewPossibilityOriginal').StoredOverviewPossibilityOriginal;
  readonly possibilityPhotoSources?: import('../diseaseHypotheses/possibilityPhotoSources').PossibilityPhotoSources;
  /** Local layout only; not provider history or authority. */
  readonly archivedA2UILayout?:
    | ArchivedA2UILayout
    | ArchivedPairedDetailsLayout
    | ArchivedConversationRichTextLayout
    | ArchivedConversationWeightedCardsLayout;
  readonly changes?: readonly import('../memory/conversationChangeText').ProposedConversationChange[];
  /** The list identity of an answer or a report that this request kept, or null
   * when it could not be kept. It is not stored with the answer either. */
  readonly keptMemory?: string | null;
  /** True when the app stored a failed save notice instead of keeping an answer. */
  readonly unsavedAnswerMemory?: true;
  readonly providerId: string;
  readonly modelId: string;
  /** Preserve the selected exploration mode without persisting route identifiers. */
  readonly entryIntent?: 'possibilities';
  readonly dailyReport?: NonNullable<ConversationEntryContext['dailyReport']>;
  readonly dailyReportSections?: readonly import('./dailyReportSectionLayout').DailyReportSectionDisplay[];
  /** Bounded dialogue context is stored with the same protected turn. */
  readonly priorDialogue?: readonly { question: string; answer: string }[];
  readonly historicalDialogueParents?: readonly HistoricalDialogueParent[];
  readonly priorUserReports?: readonly string[];
  readonly priorDialogueOmitted?: true;
  /** Set only for a validated partial result, never an uncommitted stream fragment. */
  readonly status?: 'complete' | 'partial';
  readonly sources: readonly ConversationArtifactSource[];
  readonly citations: readonly EvidenceReference[];
  readonly healthPattern?: import('../storage/savedHealthPattern').SavedHealthPattern;
  readonly healthSummary?: HealthSummaryReference;
  readonly treatmentContext?: import('../treatmentContext/types').TreatmentContext;
  readonly visitQuestions?: import('./conversationVisitQuestionReference').ConversationVisitQuestionReference;
  /** Caveats and notices of the new questions; display and save only, never a model message. */
  readonly visitQuestionGeneration?: unknown;
}

/** Retrying source capture revalidates the original answer without rerunning the model. */
export type PrepareConversationRetention = (
  signal: AbortSignal,
) => Promise<ConversationRetentionCandidate>;

/** Model memory advice is live-only, never archived or recoverable as authority. */
export function withoutLiveMemoryAdvice(
  candidate: ConversationRetentionCandidate,
) {
  return {
    ...candidate,
    mediaCurrent: undefined,
    changes: undefined,
    keptMemory: undefined,
  };
}
