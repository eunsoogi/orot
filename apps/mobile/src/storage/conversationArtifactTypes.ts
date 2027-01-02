import type { StoredPossibilityOriginal } from '../conversationTools/possibilityOriginalReceipt';
import type { ArchivedConversationRichTextLayout } from '../ragConversation/archivedConversationRichTextLayout';
import type { ArchivedConversationWeightedCardsLayout } from '../ragConversation/archivedConversationWeightedCards';
import type { ArchivedPairedDetailsLayout } from '../ragConversation/archivedPairedDetailsLayout';
import type { ArchivedA2UILayout } from '../ragConversation/conversationA2UIArchive';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationArtifactSource } from '../conversationTools/conversationArtifactSources';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { HealthSummaryReference } from '../ragConversation/healthSummary';
import type { ConversationVisitQuestionReference } from '../ragConversation/conversationVisitQuestionReference';
import type { TreatmentContext } from '../treatmentContext/types';
import type { ConversationSubmittedInput } from '../ragConversation/conversationSubmittedInput';

import type { HistoricalDialogueParent } from '../ragConversation/conversationRetention';

export interface ConversationArtifact {
  readonly id: string;
  readonly sessionId: string;
  readonly createdAt: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly entryIntent?: 'possibilities';
  readonly dailyReport?: NonNullable<ConversationEntryContext['dailyReport']>;
  readonly dailyReportSections?: readonly import('../ragConversation/dailyReportSectionLayout').DailyReportSectionDisplay[];
  readonly priorDialogue?: readonly { question: string; answer: string }[];
  readonly historicalDialogueParents?: readonly HistoricalDialogueParent[];
  readonly priorUserReports?: readonly string[];
  readonly priorDialogueOmitted?: true;
  readonly status: 'complete' | 'partial';
  readonly question: string;
  readonly submittedInput?: ConversationSubmittedInput;
  readonly answer: string;
  /** Original accepted answer instant; absent on legacy artifacts. */
  readonly answerCreatedAt?: string;
  readonly possibilityOriginal?: StoredPossibilityOriginal;
  /** Written only for a new app-owned typed request without a report receipt. */
  readonly possibilityConversationOnly?: true;
  /** Optional presentation receipt only; source actions keep the existing archive owner. */
  readonly possibilityConsultedSources?: import('../conversationTools/possibilityConsultedSources').StoredPossibilityConsultedSources;
  /** Protected local display metadata, never a tool source or model message. */
  readonly possibilityPhotoSources?: import('../diseaseHypotheses/possibilityPhotoSources').PossibilityPhotoSources;
  readonly possibilityOverviewOriginal?: import('../conversationTools/overviewPossibilityOriginal').StoredOverviewPossibilityOriginal;
  /** Local layout only; not provider history or authority. */
  readonly archivedA2UILayout?:
    | ArchivedA2UILayout
    | ArchivedPairedDetailsLayout
    | ArchivedConversationRichTextLayout
    | ArchivedConversationWeightedCardsLayout;
  /** Stored only when a user save request failed; never a bookmark target. */
  readonly unsavedAnswerMemory?: true;
  readonly proactiveMemory?: true;
  /** Display metadata only; excluded from answer/evidence and provider history. */
  readonly delivery?: import('../ragConversation/conversationMessageDelivery').ConversationMessageDelivery;
  readonly initialResponse?: { readonly callId: string; readonly text: string };
  /** Name and kind of the file this question was about; display only. */
  readonly attachedFile?: import('../ragConversation/conversationAttachedFile').ConversationAttachedFile;
  readonly sources: readonly ConversationArtifactSource[];
  /** Imported-document names and notices fixed at save; display only. */
  readonly medicalDocuments?: unknown;
  readonly citations?: readonly EvidenceReference[];
  readonly healthPattern?: import('./savedHealthPattern').SavedHealthPattern;
  readonly healthSummary?: HealthSummaryReference;
  readonly visitQuestions?: ConversationVisitQuestionReference;
  /** Kept as stored; read it only through `readVisitQuestionGeneration`. */
  readonly visitQuestionGeneration?: unknown;
  readonly treatmentContext?: TreatmentContext;
}
