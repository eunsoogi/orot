import { createDailyReportIdentity } from '@orot/domain';
import {
  createRecordRepository,
  createManualHistoryRepository,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { createDailyReportRequests } from '../dailyReportRequests';
import { createConversationDailyReport } from '../conversationDailyReport';
import { createDailyReportSourceResolver } from '../dailyReportSources';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import type { createDailyReportFeature } from '../dailyReportFeature';
import {
  prepareReportDatabase,
  reportProvider,
  reportService,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';

// Investigation only: production generation, SQLite, coordinator and source discovery; synthetic model/data.
test.each([
  'unchanged',
  'edited',
  'deleted',
  'lookup unavailable',
  'discovery unavailable',
] as const)('initial direct report: %s after final save', async change => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await prepareReportDatabase(connection.database);
    const identity = createDailyReportIdentity('2035-01-01', 'UTC')!;
    const storage = createDailyReportStorage(connection.database);
    const repository = createRecordRepository(connection.database);
    const provider = reportProvider();
    const service = reportService(connection.database, provider);
    const generated: string[] = [];
    const model = jest.spyOn(provider, 'generate');
    let failLookup = false;
    let unavailableLookupSeen = false;
    const requests = createDailyReportRequests({
      lookup: async (...args) => {
        if (failLookup) {
          failLookup = false;
          unavailableLookupSeen = true;
          return { status: 'error' as const };
        }
        return storage.lookup(...args);
      },
      currentIdentity: () => identity,
      run: async (_identity, mode, signal, observer) => {
        const result = await service({
          timeZone: 'UTC',
          scope: {},
          mode,
          signal,
          observer,
        });
        generated.push(result.status);
        if (change === 'lookup unavailable' && result.status === 'completed')
          failLookup = true;
        if (change === 'edited')
          await repository.put('health_observation', {
            ...reportObservation,
            value: { kind: 'quantity', amount: 90, unit: 'count/min' },
          });
        if (change === 'deleted')
          await repository.delete('health_observation', reportObservation.id);
        return result;
      },
    });
    const feature = requests as ReturnType<typeof createDailyReportFeature>;
    const registry = new LocalEvidenceReferenceRegistry();
    const data = {
      repository: {
        readRecord: (kind: 'health_observation', id: string) =>
          repository.get(kind, id),
      },
      loadStaleArtifacts: async () => [],
      loadMemoryRecords: async () => [],
      manualHistory: createManualHistoryRepository(connection.database),
    } as unknown as AiFeatureLocalData;
    const discovery = createSummaryArtifactDiscovery({
      database: connection.database,
      storage: createSymptomSummaryStorage(connection.database),
      data,
      registry,
    });
    if (change !== 'discovery unavailable')
      Object.assign(data, {
        summaryArtifactDiscovery: async () => discovery,
      });
    const sources = jest.fn(
      createDailyReportSourceResolver({
        data: async () => data,
        registry,
        report: feature,
      }),
    );
    const run = createConversationDailyReport({ feature, sources, registry });
    const retained = jest.fn(async () => {});
    const prepareFailed = jest.fn();
    const observer = {
      onRetentionCandidate: retained,
      onRetentionFailure: prepareFailed,
    };
    const result = await run(
      'Synthetic report request',
      identity,
      new AbortController().signal,
      observer,
    );
    expect(generated).toEqual(['completed']);
    if (change === 'unchanged') {
      expect(result.status).toBe('answer');
      expect(retained).toHaveBeenCalledTimes(1);
    } else if (
      change === 'lookup unavailable' ||
      change === 'discovery unavailable'
    ) {
      expect(result).toEqual({
        status: 'failure',
        kind: 'daily_report_retry_current',
      });
      expect(retained).not.toHaveBeenCalled();
      expect(prepareFailed).not.toHaveBeenCalled();
      const committed = await storage.lookup(identity);
      if (committed.status !== 'saved')
        throw new Error('Expected durable report');
      if (change === 'discovery unavailable')
        expect(await sources.mock.results[0]!.value).toEqual({
          status: 'unavailable',
        });
      else {
        expect(unavailableLookupSeen).toBe(true);
        expect(sources).not.toHaveBeenCalled();
      }
      Object.assign(data, {
        summaryArtifactDiscovery: async () => discovery,
      });
      const repeated = await run(
        'Synthetic report request',
        identity,
        new AbortController().signal,
        observer,
      );
      expect(repeated).toMatchObject({
        status: 'answer',
        dailyReport: {
          identity,
          runId: committed.runId,
          revision: committed.revision,
        },
      });
      expect(retained).toHaveBeenCalledTimes(1);
      expect(prepareFailed).not.toHaveBeenCalled();
      expect(generated).toEqual(['completed', 'reused']);
      expect(await storage.lookup(identity)).toEqual(committed);
      expect(
        model.mock.calls.filter(([request]) =>
          request.messages.some(
            message =>
              message.role === 'user' &&
              typeof message.content === 'string' &&
              message.content.includes('"facts":['),
          ),
        ),
      ).toHaveLength(1);
    } else {
      expect(result).toEqual({ status: 'failure', kind: 'stale_evidence' });
      expect(sources).not.toHaveBeenCalled();
      expect(retained).not.toHaveBeenCalled();
    }
  } finally {
    connection.close();
  }
});
