import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { reportObservation } from './dailyReportFailureStageFixtures';
import { createMountedShortcutRoundTrip } from './mountedShortcutRoundTrip';

// Share the exact scout, scoped tool and final-answer protocol with the mounted
// first-send tests. The follow-up suite's separate archive owner stays intact.
export { syntheticPossibilityReportWorkflow as syntheticPossibilityFollowUpModel } from './possibilityReportWorkflow';

/** Mount the conversation and the At a Glance possibility widget over one
 * synthetic archive with one health record. The caller's runner owns runs.
 * The test file mocks `secureDatabase` and `conversationExecutionNative`. */
export async function mountPossibilityFollowUpFeature(
  ragRunner: typeof runRagConversationTurn,
) {
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(
    async database => {
      const repository = createRecordRepository(database);
      const at = '2026-10-02T10:00:00Z';
      if (!(await repository.get('health_observation', reportObservation.id)))
        await repository.put('health_observation', {
          ...reportObservation,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
        });
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(candidate => candidate === database);
      const data: AiFeatureLocalData = {
        ...localData([]).data,
        readHealthContext: createHealthContextReader(database),
        repository: {
          ...localData([]).data.repository,
          readRecord: repository.get.bind(repository),
        },
        openConversationArtifactStorage: async () =>
          createConversationArtifactStorage(database),
      };
      const dependencies = {
        ragRunner,
        loadLocalData: async () => data,
        externalQueryConsent: { authorize: async () => 'denied' as const },
      };
      return {
        services: createAiFeatureServices(consent, dependencies),
        dependencies,
        consent,
      };
    },
    { archiveOwner: true, overview: true },
  );
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
  return feature;
}
