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
  readonly selectedAi?: () => Promise<ReturnType<typeof requireSelectedAi>>;
  readonly captureSelectionWitness?: () =>
    | ((providerId: string, purpose?: 'template') => (() => boolean) | null)
    | undefined;
  readonly restoreHealthSummary?: (
    reference: import('../../ragConversation/healthSummary').HealthSummaryReference,
  ) => Promise<
    import('../../ragConversation/healthSummary').HealthSummaryResult | null
  >;
  readonly loadSavedVisitQuestions?: AiFeatureServices['loadSavedVisitQuestions'];
}
