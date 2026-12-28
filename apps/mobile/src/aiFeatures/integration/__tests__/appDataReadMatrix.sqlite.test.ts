import { createDailyReportIdentity } from '@orot/domain';
import { toolCallingModel } from '../../../conversationTools/testSupport/toolCallingModel';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { generatedSaveDeclarations } from '../../../conversationTools/generatedSaveDeclarations';
import { statementSaveDeclarations } from '../../../conversationTools/statementSaveDeclarations';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { registeredLiveConversationTools } from '../../../voiceConversation/liveConversationToolPolicy';
import { createDailyReportService } from '../dailyReportService';
import { dailyReadPolicy } from '../dailyReportReadPolicy';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { consent, localData } from '../testSupport/featureServiceFixtures';
import { createResearchInputTracker } from '../researchInputTracker';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';

test('inventory parity holds across text chat, Live v4, and Daily policy', async () => {
  const catalog = Object.values(appDataReads);
  expect(catalog).toHaveLength(9);
  // A saved recording is read only when the user names it, so the Daily report,
  // which runs without a user request, does not have that read. A call also
  // registers the saves of the user's words and of stored originals.
  const asked = [...catalog, conversationToolIds.recordingTranscript];
  expect([...registeredLiveConversationTools]).toEqual([
    ...asked,
    ...statementSaveDeclarations.map(({ name }) => name),
    ...generatedSaveDeclarations.map(({ name }) => name),
  ]);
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
    selected: toolCallingModel,
    data,
    registry,
    researchInputs: createResearchInputTracker(registry, data, 'synthetic'),
    publicSearchSucceeded: false,
  });
  expect(
    conversation.tools.every(tool => tool.execution === 'local_read_only'),
  ).toBe(true);
  expect(conversation.tools.map(tool => tool.id).sort()).toEqual(
    [...asked].sort(),
  );
  const prepared = conversation.prepareExecution({
    selected,
    operationRunId: 'conversation-matrix',
    consent,
  });
  expect(prepared.tools.map(tool => tool.id).sort()).toEqual([...asked].sort());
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
    const historyModel = reportProvider(
      '{"type":"result","value":{"indexes":[0]}}',
    );
    const historyService = createDailyReportService({
      database,
      now: () => '2034-12-31T12:00:00Z',
      createRunId: () => 'historical-run',
      resolveSelected: async () => selectedReportProvider(historyModel, true),
      consent: dailyTestConsent(),
    });
    const historicalResult = await historyService(reportRequest());
    expect(historicalResult.status).toBe('completed');
    const baseline = await Promise.all([
      records.get('health_observation', yesterdayObservation.id),
      records.get('health_observation', reportObservation.id),
    ]);

    const openNativeDailyDocumentOwner = jest.fn();
    const remoteModel = reportProvider(
      '{"type":"result","value":{"indexes":[0]}}',
    );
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
            ? selectedReportProvider(remoteModel, true)
            : { status: 'unavailable' as const },
        consent: dailyTestConsent(authorize),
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
    expect(
      remoteGenerate.mock.calls[0]?.[0].tools?.map(tool => tool.name),
    ).toEqual(
      offerConversationTools({
        feature: 'daily-summary',
        model: { toolCalling: true },
        searchConsent: [],
      }).offered,
    );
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
