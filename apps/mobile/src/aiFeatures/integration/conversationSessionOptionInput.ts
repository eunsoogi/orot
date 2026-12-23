import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureServices } from './featureServices';
import type { requireSelectedAi } from './provider';
import type { ConversationSessionOptions } from '../../ragConversation/conversationSessionTypes';

/** Dependencies for protected conversation restoration and its continuous-model identity. */
export interface ConversationSessionOptionInput {
  readonly ordinaryMemory?: ConversationSessionOptions['ordinaryMemory'];
  readonly coldResume?: ConversationSessionOptions['coldResume'];
  readonly loadLocalData: () => Promise<AiFeatureLocalData>;
  readonly registry: LocalEvidenceReferenceRegistry;
  /** Claim the conversation lease without a catalog fetch. Photos keep their own capability check. */
  readonly selectText?: () => Promise<ReturnType<typeof requireSelectedAi>>;
  readonly selectRetainedSession?: (
    signal: AbortSignal,
  ) => Promise<ReturnType<typeof requireSelectedAi>>;
  readonly selectedAi?: () => Promise<ReturnType<typeof requireSelectedAi>>;
  readonly captureSelectionWitness?: () =>
    | ((
        providerId: string,
        purpose?: import('../../providers/selection/conversationNativeSelectionWitness').SelectionWitnessPurpose,
      ) => (() => boolean) | null)
    | undefined;
  readonly restoreHealthSummary?: (
    reference: import('../../ragConversation/healthSummary').HealthSummaryReference,
  ) => Promise<
    import('../../ragConversation/healthSummary').HealthSummaryResult | null
  >;
  readonly loadSavedVisitQuestions?: AiFeatureServices['loadSavedVisitQuestions'];
  /** The typed turn's consent port; photo and file turns reuse it for tools. */
  readonly consent?: import('@orot/agent-runtime').ExecutionConsentPort;
}
