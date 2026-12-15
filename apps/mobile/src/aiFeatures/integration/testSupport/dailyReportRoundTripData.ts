import {
  createManualHistoryRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import type { AiFeatureLocalData } from '../localData';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { apple, localData, selectionStore } from './featureServiceFixtures';
import { reportObservation } from './dailyReportFailureStageFixtures';

/** A reopened shortcut must see the original row and its original timestamps. */
export async function seedReportObservation(database: SqlDatabase) {
  const repository = createRecordRepository(database);
  const now = new Date(Date.now() - 1000).toISOString();
  if (!(await repository.get('health_observation', reportObservation.id)))
    await repository.put('health_observation', {
      ...reportObservation,
      effectiveAt: now,
      recordedAt: now,
      ingestedAt: now,
    });
  return repository;
}

/** All readers use the same SQLite owner, including delayed summary lookups. */
export function reportRoundTripData(
  database: SqlDatabase,
  repository: ReturnType<typeof createRecordRepository>,
) {
  const data: AiFeatureLocalData = {
    ...localData([]).data,
    repository: {
      ...localData([]).data.repository,
      readRecord: repository.get.bind(repository),
    },
    manualHistory: createManualHistoryRepository(database),
    openConversationArtifactStorage: async () =>
      createConversationArtifactStorage(database),
    summaryArtifactDiscovery: async registry =>
      createSummaryArtifactDiscovery({
        database,
        storage: createSymptomSummaryStorage(database),
        registry,
        data,
      }),
  };
  return data;
}

/** Keep the scripted provider bound to the selection for this mount only. */
export function reportRoundTripDependencies(
  provider: typeof apple.provider,
  data: AiFeatureLocalData,
) {
  const selection = { providerId: provider.id, modelId: apple.modelId };
  const dependencies = {
    selectedAi: {
      selectionStore: selectionStore(selection),
      loadAppleOption: async () => ({ ...apple, provider }),
    },
    loadLocalData: async () => data,
  };
  return dependencies;
}
