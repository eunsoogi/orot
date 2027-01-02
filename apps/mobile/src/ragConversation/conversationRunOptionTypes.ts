import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceReference,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { ConversationWorkflowContinuation } from './conversationWorkflowContinuation';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import type { createConversationDocumentRangeRecovery } from '../aiFeatures/integration/conversationDocumentRangeRecovery';
import type { EvidenceSourceReadResult } from '../aiFeatures/integration/evidenceSourceDocument';
import type { LocalE5RagService } from '../rag/localE5RagService';
import type {
  GroundedRagAnswer,
  RagConversationCurrentEvidence,
  RagConversationMessage,
} from './task';
import type { ConversationIntent } from '../aiFeatures/integration/conversationIntent';
export interface RagConversationRunOptions {
  readonly continuation?: ConversationWorkflowContinuation;
  readonly onInitialSearchStatus?: (
    status: import('./unreadSourceNotice').WebSearchStatus,
  ) => void;
  readonly question: string;
  /** Current-turn semantic guidance, not a permission or an admitted source. */
  readonly ordinaryEvidenceIntent?: import('@orot/agent-runtime').ConversationEvidenceIntent;
  readonly entryIntent?: ConversationIntent;
  /** App-owned non-ordinary routes can deny optional structured presentation. */
  readonly suppressA2UIPresentation?: true;
  readonly authoredCurrentRequest?: boolean;
  readonly typedPossibilityReport?: boolean;
  readonly explicitPossibilityChoice?: boolean;
  readonly fixedOverviewPossibility?: boolean;
  /** Only the isolated app-owned source route sets this; not a model instruction. */
  readonly selectedSource?: true;
  readonly selectedFileEvidence?: readonly EvidenceItem[];
  readonly targetVisitEvidence?: EvidenceItem;
  readonly dailyReportEvidence?: readonly EvidenceItem[];
  /** Photo evidence and its explicit payload consent must arrive together. */
  readonly photoEvidence?: readonly EvidenceItem[];
  /** Dated observations of earlier Conversation photos for a routed report; never citable. */
  readonly conversationPhotoContext?: readonly string[];
  readonly previousMessages: readonly RagConversationMessage[];
  /** Locally revalidated prior turns; assistant text is dialogue context, not medical evidence. */
  readonly validatedPriorTurns?: readonly {
    question: string;
    answer: string;
  }[];
  readonly priorDialogueSummary?: string;
  readonly priorDialogueOmitted?: boolean;
  /** The prior dialogue was admitted by the route's own history budget (the
   * conversation context workflow). Serializers must not trim it again, so
   * the model receives what the omission notice describes. */
  readonly priorDialogueBudgeted?: boolean;
  /** The actual input window declared by the selected model, used for context sizing. */
  readonly contextWindowTokens?: number;
  readonly historySizing?: import('../aiFeatures/integration/measuredConversationHistory').MeasuredHistoryOwner;
  readonly loadCurrentEvidence: (
    question: string,
    signal: AbortSignal,
  ) => Promise<RagConversationCurrentEvidence>;
  readonly rag: Pick<LocalE5RagService, 'search'>;
  /** Public search results are already retrieved and are not local embedding hits. */
  readonly publicEvidence?: EvidenceBatch;
  readonly resolveLocalEvidenceIdentity?: LocalEvidenceIdentityResolver;
  readonly proveCanonicalHealthPromptEvidence?: (item: EvidenceItem) => boolean;
  readonly documentRangeRecovery?: ReturnType<
    typeof createConversationDocumentRangeRecovery
  >;
  readonly proveCanonicalDocumentPromptEvidence?: (
    item: EvidenceItem,
  ) => boolean;
  readonly proveCanonicalMedicationSensorPromptEvidence?: (
    item: EvidenceItem,
  ) => boolean;
  readonly readHistoricalArtifact?: (
    reference: EvidenceReference,
    signal: AbortSignal,
  ) => Promise<EvidenceSourceReadResult>;
  readonly onValidatedEvidence?: (
    references: readonly EvidenceReference[],
  ) => void;
  readonly workflow: Omit<
    MultiAgentWorkflowOptions<GroundedRagAnswer>,
    'request' | 'context' | 'task' | 'initialEvidence'
  >;
}
