import { createDailyReportIdentity } from '@orot/domain';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationDailyReport } from '../../../aiFeatures/integration/conversationDailyReport';
import { createDailyReportRequests } from '../../../aiFeatures/integration/dailyReportRequests';
import { createDailyReportSourceResolver } from '../../../aiFeatures/integration/dailyReportSources';
import { createSummaryArtifactDiscovery } from '../../../aiFeatures/integration/summaryArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../../../aiFeatures/integration/localData';
import type { AiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportService,
} from '../../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { setup } from '../../../ragConversation/testSupport/continuousSessionFixture';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';

export const identity = createDailyReportIdentity('2035-01-01', 'UTC');

export async function dailyArtifactFixture(path = ':memory:', day = identity) {
  const connection = openSqliteTestDatabase(path);
  const { database } = connection;
  await prepareReportDatabase(database);
  const reportStorage = createDailyReportStorage(database);
  let selectedDatabase = database;
  const model = reportProvider();
  const generate = jest.spyOn(model, 'generate');
  const run = reportService(database, model);
  const requestOwner = createDailyReportRequests({
    currentIdentity: () => day,
    lookup: async (reportIdentity, signal, mode) => {
      const owner = selectedDatabase;
      const result = await createDailyReportStorage(owner).lookup(
        reportIdentity,
        signal,
        mode,
      );
      return mode === 'overview-presentation' &&
        (result.status === 'saved' ||
          result.status === 'missing' ||
          result.status === 'deleted')
        ? { ...result, presentationOwner: () => selectedDatabase === owner }
        : result;
    },
    run: (_identity, mode, signal, observer) =>
      run({ timeZone: day.timeZone, scope: {}, mode, signal, observer }),
  });
  // Only the common request/storage subset is exercised; no real native provider.
  const feature = requestOwner as NonNullable<AiFeatureServices['dailyReport']>;
  const registry = new LocalEvidenceReferenceRegistry();
  const repository = createRecordRepository(database);
  const data = {
    repository: {
      readRecord: (kind: 'health_observation', id: string) =>
        repository.get(kind, id),
    },
    loadStaleArtifacts: async () => [],
    loadMemoryRecords: async () => [],
    manualHistory: createManualHistoryRepository(database),
    findIdentifiers: async () => [reportObservation.id],
  } as unknown as AiFeatureLocalData;
  const discovery = createSummaryArtifactDiscovery({
    database,
    storage: createSymptomSummaryStorage(database),
    data,
    registry,
  });
  Object.assign(data, { summaryArtifactDiscovery: async () => discovery });
  const sources = createDailyReportSourceResolver({
    data: async () => data,
    registry,
    report: feature,
  });
  const sendDaily = createConversationDailyReport({
    feature,
    sources,
    registry,
  });
  const send: AiFeatureServices['sendRagMessage'] = async (
    question,
    _history,
    signal,
    observer,
    entry,
  ) => {
    if (entry?.intent !== 'daily-report' || !entry.reportRequest || !signal)
      throw new Error('The exact existing typed turn is required.');
    return sendDaily(
      question,
      entry.reportRequest,
      signal,
      observer,
      entry.directDailyReportRequest,
    );
  };
  const sendRagMessage = jest.fn(send);
  const retention = await setup();
  const store = createConversationSessions({
    retention: retention.options.retention,
  });
  return {
    store,
    data,
    registry,
    generate,
    model,
    repository,
    database,
    retention,
    reportStorage,
    selectDatabase: (next: typeof database) => {
      selectedDatabase = next;
    },
    services: {
      dailyReport: feature,
      dailyReportSources: sources,
      sendRagMessage,
    },
    close() {
      store.dispose();
      retention.store.dispose();
      retention.close();
      connection.close();
    },
  };
}
