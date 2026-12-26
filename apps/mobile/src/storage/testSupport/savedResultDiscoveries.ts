import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import type { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createResearchArtifactDiscovery } from '../../aiFeatures/integration/researchArtifactDiscovery';
import { createSummaryArtifactDiscovery } from '../../aiFeatures/integration/summaryArtifactDiscovery';
import type { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { createResearchArtifactStorage } from '../researchArtifactStorage';
import type { createSymptomSummaryStorage } from '../symptomSummaryStorage';

type Stores = {
  readonly storage: ReturnType<typeof createConversationArtifactStorage>;
  readonly summaries: ReturnType<typeof createSymptomSummaryStorage>;
  readonly research: ReturnType<typeof createResearchArtifactStorage>;
};

/** The readers of saved AI results over one database. The app imports them
 * when they are first needed, which a test host cannot do. */
export const savedResultDiscoveries = (
  database: SqlDatabase,
  { storage, summaries, research }: Stores,
  data: () => AiFeatureLocalData,
) => ({
  openConversationArtifactStorage: async () => storage,
  conversationArtifactDiscovery: async (
    registry: LocalEvidenceReferenceRegistry,
  ) =>
    createConversationArtifactDiscovery({
      database,
      storage,
      registry,
      data: data(),
    }),
  researchArtifactDiscovery: async () =>
    createResearchArtifactDiscovery(research),
  summaryArtifactDiscovery: async (registry: LocalEvidenceReferenceRegistry) =>
    createSummaryArtifactDiscovery({
      database,
      storage: summaries,
      registry,
      data: data(),
    }),
});
