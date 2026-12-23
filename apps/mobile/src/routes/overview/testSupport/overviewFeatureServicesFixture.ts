import type { AiFeatureServiceDependencies } from '../../../aiFeatures/integration/featureServices';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import {
  apple,
  consent,
  localData,
  selectionStore,
} from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';

/** The stock At a Glance feature services over a synthetic health archive,
 * with the on-device model selected. No model or provider is contacted. */
export async function overviewFeatureServicesFixture(databasePath?: string) {
  const f = await healthContextFixture(undefined, databasePath);
  const artifactStorage = createConversationArtifactStorage(f.database);
  const dependencies: AiFeatureServiceDependencies = {
    selectedAi: {
      selectionStore: selectionStore({
        providerId: apple.provider.id,
        modelId: apple.modelId,
      }),
      loadAppleOption: async () => apple,
    },
    loadLocalData: async () => ({
      ...localData([]).data,
      readHealthContext: f.read,
      openConversationArtifactStorage: async () => artifactStorage,
    }),
  };
  return {
    ...f,
    artifactStorage,
    services: createAiFeatureServices(consent, dependencies),
  };
}
