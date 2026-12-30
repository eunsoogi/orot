import type { DeletionRevalidationStorage } from '../../memory/deletionAwareEvidenceRevalidation';
import type {
  MultiAgentWorkflowOptions,
  ExternalMedicalQueryConsentPort,
} from '@orot/agent-runtime';
import type { runRagConversationTurn } from '../../ragConversation/service';
import type { EuropePmcMedicalEvidenceService } from '../../externalMedicalEvidence/europePmc';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { SelectedAiResolution } from './provider';
import type { createDailyReportSourceResolver } from './dailyReportSources';

/** Ports needed to execute one conversation with local and public evidence. */
export interface RagConversationServiceDependencies {
  readonly deletionRevalidationStorage?: DeletionRevalidationStorage;
  readonly consent: MultiAgentWorkflowOptions['consent'];
  readonly queryConsent: ExternalMedicalQueryConsentPort;
  readonly externalEvidence: EuropePmcMedicalEvidenceService;
  readonly loadLocalData: () => Promise<AiFeatureLocalData>;
  readonly selectedAi: (
    signal?: AbortSignal,
  ) => Promise<Extract<SelectedAiResolution, { status: 'ready' }>>;
  /** Resolve the saved pair's full catalog entry only for earlier photo input. */
  readonly selectedAiForImages?: RagConversationServiceDependencies['selectedAi'];
  readonly selectedAiForReport?: (
    signal: AbortSignal,
    allowPendingContext?: boolean,
  ) => ReturnType<RagConversationServiceDependencies['selectedAi']>;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly ragRunner: typeof runRagConversationTurn;
  readonly createOperationRunId?: () => string;
  readonly overviewDailyReport?: import('../../conversationTools/overviewDailyReportView').OverviewDailyReportLookup;
  readonly resolveDailyReport?: ReturnType<
    typeof createDailyReportSourceResolver
  >;
}
