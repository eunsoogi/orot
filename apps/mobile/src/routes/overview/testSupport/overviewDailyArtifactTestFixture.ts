import { passThroughRag } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createDailyReportIdentity } from '@orot/domain';
import {
  createManualHistoryRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationDailyReport } from '../../../aiFeatures/integration/conversationDailyReport';
import { createDailyReportRequests } from '../../../aiFeatures/integration/dailyReportRequests';
import { createDailyReportSourceResolver } from '../../../aiFeatures/integration/dailyReportSources';
import { createSummaryArtifactDiscovery } from '../../../aiFeatures/integration/summaryArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../../../aiFeatures/integration/localData';
import type {
  AiFeatureServiceDependencies,
  AiFeatureServices,
} from '../../../aiFeatures/integration/featureServices';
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
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';

export const identity = createDailyReportIdentity('2035-01-01', 'UTC');

/** The app's own owner of Daily Report requests over one day's saved reports. */
export function savedDailyReports(
  day: typeof identity,
  owned: () => SqlDatabase,
  run: ReturnType<typeof reportService>,
) {
  const requestOwner = createDailyReportRequests({
    currentIdentity: () => day,
    lookup: async (reportIdentity, signal, mode) => {
      const owner = owned();
      const result = await createDailyReportStorage(owner).lookup(
        reportIdentity,
        signal,
        mode,
      );
      return mode === 'overview-presentation' &&
        (result.status === 'saved' ||
          result.status === 'missing' ||
          result.status === 'deleted' ||
          result.status === 'stale')
        ? { ...result, presentationOwner: () => owned() === owner }
        : result;
    },
    run: (_identity, mode, signal, observer) =>
      run({ timeZone: day.timeZone, scope: {}, mode, signal, observer }),
  });
  // Only the common request/storage subset is exercised; no real native provider.
  return requestOwner as NonNullable<AiFeatureServices['dailyReport']>;
}

export async function dailyArtifactFixture(
  path = ':memory:',
  day = identity,
  remoteProcessing = false,
) {
  const connection = openSqliteTestDatabase(path);
  const { database } = connection;
  await prepareReportDatabase(database);
  const reportStorage = createDailyReportStorage(database);
  let selectedDatabase = database;
  const model = reportProvider();
  const selected = selectedTextProvider(model, remoteProcessing);
  const generate = jest.spyOn(model, 'generate');
  const authorize = jest.fn(async () => 'authorized' as const);
  let runSequence = 0;
  const run = reportService(database, model, {
    remoteProcessing,
    authorize,
    createRunId: () =>
      ++runSequence === 1 ? 'synthetic-run' : `synthetic-run-${runSequence}`,
  });
  const feature = savedDailyReports(day, () => selectedDatabase, run);
  const registry = new LocalEvidenceReferenceRegistry();
  const repository = createRecordRepository(database);
  const data = {
    rag: passThroughRag,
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
      entry.regenerateDailyReport,
    );
  };
  const sendRagMessage = jest.fn(send);
  const retention = await setup(selected.selection);
  const store = createConversationSessions({
    retention: retention.options.retention,
  });
  const services = {
    dailyReport: feature,
    dailyReportSources: sources,
    sendRagMessage,
  };
  const selectedAi: AiFeatureServiceDependencies['selectedAi'] = {
    selectionStore: {
      load: async () => selected.selection,
      save: async () => {},
      clear: async () => {},
    },
    loadAppleOption: async () => selected.option,
  };
  return {
    store,
    selection: selected.selection,
    // App and Daily resolve the same synthetic pair through their real guards.
    appDependencies(withSelectedModel: boolean): AiFeatureServiceDependencies {
      return {
        ...(withSelectedModel ? { selectedAi } : {}),
        conversationFixture: live => ({ ...live, ...services }),
      };
    },
    data,
    registry,
    generate,
    authorize,
    model,
    repository,
    database,
    retention,
    reportStorage,
    selectDatabase: (next: typeof database) => {
      selectedDatabase = next;
    },
    services,
    close() {
      store.dispose();
      retention.store.dispose();
      retention.close();
      connection.close();
    },
  };
}
