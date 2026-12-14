import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { registeredLiveConversationTools } from '../../../voiceConversation/liveConversationToolPolicy';
import { createDailyReportService } from '../dailyReportService';
import { dailyReadPolicy } from '../dailyReportReadPolicy';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  apple,
  consent,
  localData,
  selectionStore,
} from '../featureServiceFixtures';
import { createHealthSummaryService } from '../healthSummaryService';
import { requireSelectedAi, resolveSelectedAiProvider } from '../provider';
import { createResearchInputTracker } from '../researchInputTracker';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';

test('inventory parity holds across text chat, Live v4, Daily policy, and Health Summary', async () => {
  const catalog = Object.values(appDataReads);
  expect(catalog).toHaveLength(9);
  expect([...registeredLiveConversationTools]).toEqual(catalog);
  expect(Object.keys(dailyReadPolicy).sort()).toEqual([...catalog].sort());

  const registry = new LocalEvidenceReferenceRegistry();
  const noop = jest.fn(async () => ({ items: [], totalCount: 0 }) as never);
  const data = {
    ...localData([]).data,
    readHealthContext: jest.fn(async () => ({}) as never),
    summaryArtifactDiscovery: noop,
    conversationArtifactDiscovery: noop,
    researchArtifactDiscovery: noop,
  };
  const { selected } = publicEvidenceFixture();
  const conversation = createConversationToolBundle({
    data,
    registry,
    researchInputs: createResearchInputTracker(registry, data, 'synthetic'),
    publicSearchSucceeded: false,
    selected,
  });
  expect(
    conversation.tools.every(tool => tool.execution === 'local_read_only'),
  ).toBe(true);
  expect(conversation.tools.map(tool => tool.id).sort()).toEqual(
    [...catalog].sort(),
  );
  const prepared = conversation.prepareExecution({
    selected,
    operationRunId: 'conversation-matrix',
    consent,
  });
  expect(prepared.tools.map(tool => tool.id).sort()).toEqual(
    [...catalog].sort(),
  );

  const fixture = await healthContextFixture();
  try {
    let summaryOptions:
      | Parameters<
          typeof import('../../../diseaseHypotheses/task').runDiseaseHypothesisAnalysis
        >[0]
      | undefined;
    const summaryService = createHealthSummaryService({
      selectedAi: async () =>
        requireSelectedAi(
          await resolveSelectedAiProvider({
            selectionStore: selectionStore({
              providerId: apple.provider.id,
              modelId: apple.modelId,
            }),
            loadAppleOption: async () => apple,
          }),
        ),
      loadData: async () => ({
        ...localData([]).data,
        readHealthContext: fixture.read,
      }),
      registry: fixture.registry,
      consent,
      runner: (async options => {
        summaryOptions = options;
        return {
          status: 'workflow',
          result: { status: 'needs_clarification', message: 'insufficient' },
        } as never;
      }) as typeof import('../../../diseaseHypotheses/task').runDiseaseHypothesisAnalysis,
      storage: async () => fixture.storage,
      createRunId: () => 'summary-matrix',
      now: () => '2026-10-06T00:00:00Z',
    });
    const summaryResult = await summaryService(
      {
        question: '건강 요약 도구 확인',
        window: {
          fromInclusive: '2026-10-01T00:00:00Z',
          toExclusive: '2026-10-05T00:00:00Z',
          timeZone: 'UTC',
        },
      },
      new AbortController().signal,
    );
    expect(summaryResult).toMatchObject({
      failure: { status: 'insufficient' },
    });
    expect(summaryOptions?.tools.map(tool => tool.id)).toEqual([
      appDataReads.health,
      appDataReads.documents,
    ]);
    expect(summaryOptions?.execution.allowedScope.sourceKinds).toEqual([
      'personal_record',
    ]);
  } finally {
    fixture.close();
  }
});

test('Daily keeps remote providers isolated, preserves historical reports, and never mutates DB records', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const { database } = connection;
    await prepareReportDatabase(database);
    const records = createRecordRepository(database);
    const yesterdayObservation = {
      ...reportObservation,
      id: 'yesterday-observation',
      effectiveAt: '2034-12-31T01:00:00Z',
      recordedAt: '2034-12-31T01:00:00Z',
      ingestedAt: '2034-12-31T01:00:00Z',
    };
    await records.put('health_observation', yesterdayObservation);
    const yesterdayIdentity = createDailyReportIdentity('2034-12-31', 'UTC');
    const historyModel = reportProvider('{"indexes":[0]}');
    const historyService = createDailyReportService({
      database,
      now: () => '2034-12-31T12:00:00Z',
      createRunId: () => 'historical-run',
      resolveSelected: async () => ({
        ...publicEvidenceFixture().selected,
        provider: historyModel,
      }),
      consent: { authorize: async () => 'authorized' },
    });
    const historicalResult = await historyService(reportRequest());
    expect(historicalResult.status).toBe('completed');
    const baseline = await Promise.all([
      records.get('health_observation', yesterdayObservation.id),
      records.get('health_observation', reportObservation.id),
    ]);

    const openNativeDailyDocumentOwner = jest.fn();
    const { selected } = publicEvidenceFixture();
    const remoteModel = reportProvider('{"indexes":[0]}');
    const remoteGenerate = jest.spyOn(remoteModel, 'generate');
    const runWith = (
      authorize: () => Promise<'authorized' | 'renewal_required'>,
      available = true,
      runId = 'remote-run',
    ) =>
      createDailyReportService({
        database,
        openNativeDailyDocumentOwner,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => runId,
        resolveSelected: async () =>
          available
            ? { ...selected, provider: remoteModel }
            : { status: 'unavailable' as const },
        consent: { authorize },
      })(reportRequest());

    await expect(
      runWith(async () => 'renewal_required', true, 'denied-run'),
    ).resolves.toEqual({ status: 'failed', code: 'consent_required' });
    expect(remoteGenerate).not.toHaveBeenCalled();

    await expect(
      runWith(async () => 'authorized', false, 'unavailable-run'),
    ).resolves.toEqual({ status: 'failed', code: 'provider_unavailable' });

    const remoteResult = await runWith(
      async () => 'authorized',
      true,
      'allowed-remote-run',
    );
    expect(remoteResult.status).toBe('completed');
    expect(remoteGenerate).toHaveBeenCalledTimes(1);
    expect(remoteGenerate.mock.calls[0]?.[0].tools).toBeUndefined();
    expect(openNativeDailyDocumentOwner).not.toHaveBeenCalled();
    expect(
      await Promise.all([
        records.get('health_observation', yesterdayObservation.id),
        records.get('health_observation', reportObservation.id),
      ]),
    ).toEqual(baseline);

    const storage = createDailyReportStorage(database);
    const reopenedYesterday = await storage.lookup(yesterdayIdentity);
    const reopenedToday = await storage.lookup(
      createDailyReportIdentity('2035-01-01', 'UTC'),
    );
    expect(reopenedYesterday.status).toBe('saved');
    expect(reopenedToday.status).toBe('saved');
  } finally {
    connection.close();
  }
});
