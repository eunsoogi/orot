import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import * as secure from '../../../storage/secureDatabase';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { savedResultDiscoveries } from '../../../storage/testSupport/savedResultDiscoveries';
import { openAiFeatureLocalData, type AiFeatureLocalData } from '../localData';

/** Opens the file as the app's own database, as after a restart. The calling
 * test mocks the module that opens it. */
export function openLockedSourceDatabase(file: string) {
  const { close, ...raw } = openSqliteTestDatabase(file);
  const database = guardedNativeDatabase(raw.database);
  const records = createRecordRepository(database);
  jest.mocked(secure.openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest.mocked(secure.openLocalStorage).mockResolvedValue(records as never);
  jest
    .mocked(secure.isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(owner => owner === database);
  const stores = {
    storage: createConversationArtifactStorage(database),
    summaries: createSymptomSummaryStorage(database),
    research: createResearchArtifactStorage(database),
  };
  let data: AiFeatureLocalData | undefined;
  const loadLocalData = async () =>
    (data ??= {
      ...(await openAiFeatureLocalData()),
      ...savedResultDiscoveries(database, stores, () => data!),
    });
  return { database, records, close, loadLocalData };
}
