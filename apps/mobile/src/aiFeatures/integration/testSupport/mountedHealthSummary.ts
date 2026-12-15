import { createRecordRepository } from '@orot/storage';
import { createMountedShortcutRoundTrip } from './mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { apple, localData, selectionStore } from './featureServiceFixtures';
import { reportObservation } from './dailyReportFailureStageFixtures';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';

export function mountedHealthSummary(generate: typeof apple.provider.generate) {
  const provider = { ...apple.provider, generate, stream: undefined };
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  return createMountedShortcutRoundTrip(async database => {
    const repository = createRecordRepository(database);
    const at = '2026-10-02T10:00:00Z';
    if (!(await repository.get('health_observation', reportObservation.id)))
      await repository.put('health_observation', {
        ...reportObservation,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
      });
    const selection = { providerId: provider.id, modelId: apple.modelId };
    const dependencies = {
      selectedAi: {
        selectionStore: selectionStore(selection),
        loadAppleOption: async () => ({ ...apple, provider }),
      },
      loadLocalData: async () => ({
        ...localData([]).data,
        readHealthContext: createHealthContextReader(database),
        openConversationArtifactStorage: async () =>
          createConversationArtifactStorage(database),
      }),
      summaryStorage: async () => createSymptomSummaryStorage(database),
      externalQueryConsent: { authorize: async () => 'denied' as const },
    };
    return {
      services: createAiFeatureServices(consent, dependencies),
      dependencies,
      consent,
    };
  });
}
