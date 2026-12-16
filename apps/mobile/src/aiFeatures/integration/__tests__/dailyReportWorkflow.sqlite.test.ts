import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import * as evidence from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { observeConversationGraph } from '../../../ragConversation/testSupport/observeConversationGraph';
import * as diagnostics from '../../../providers/diagnostics';
import * as persistence from '../dailyReportCandidatePersistence';
import { createDailyReportService } from '../dailyReportService';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

afterEach(() => jest.restoreAllMocks());

// Measured at the service boundary before graph routing. A snapshot includes
// both the selected evidence and the revision proof used for a later save.
test.each([
  ['approved', 3, 1, 1, 'completed'],
  ['freshness-unavailable', 3, 1, 1, 'completed'],
  ['denied', 1, 0, 0, 'consent_required'],
  ['cancelled', 1, 0, 0, 'cancelled'],
  ['malformed', 2, 1, 0, 'malformed_output'],
  ['changed', 3, 1, 0, 'source_unconfirmed_after_dispatch'],
  ['refused', 2, 1, 0, 'provider_unavailable'],
  ['oversized', 1, 0, 0, 'budget_exceeded'],
  ['unavailable', 0, 0, 0, 'provider_unavailable'],
  ['unsupported', 0, 0, 0, 'provider_unavailable'],
  ['wrong-model', 0, 0, 0, 'provider_unavailable'],
] as const)(
  'remote Daily %s reads %i snapshots, calls the model %i times and saves %i times',
  async (mode, reads, calls, writes, expected) => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const { database } = connection;
      await prepareReportDatabase(database);
      const controller = new AbortController();
      const provider = new InMemoryFakeLanguageModelProvider({
        id: 'synthetic-daily-text',
        capabilities: {
          inputTypes: mode === 'unsupported' ? ['audio'] : ['text'],
          streaming: false,
          toolCalling: false,
          processing: 'remote',
          ...(mode === 'oversized' ? { contextWindowTokens: 512 } : {}),
        },
        ...(mode === 'refused'
          ? {
              error: {
                code: 'safety_refusal' as const,
                message: '',
                retryable: false,
              },
            }
          : {}),
        response: {
          text: JSON.stringify({ indexes: [mode === 'malformed' ? 999 : 0] }),
          toolCalls: [],
          finishReason: 'complete',
        },
      });
      const selected = selectedReportProvider(provider, true);
      if (selected.status !== 'ready') throw new Error('Expected selection.');
      const resolveSelected = jest.fn(async () =>
        mode === 'wrong-model'
          ? {
              ...selected,
              selection: { ...selected.selection, modelId: 'replaced' },
            }
          : mode === 'unavailable'
            ? {
                ...selected,
                option: {
                  ...selected.option,
                  availability: {
                    status: 'unavailable' as const,
                    message: 'Unavailable',
                  },
                },
              }
            : selected,
      );
      const authorize = jest.fn(async () => {
        if (mode === 'cancelled') controller.abort();
        return mode === 'denied'
          ? ('renewal_required' as const)
          : ('authorized' as const);
      });
      const snapshot = evidence.readDailyReportSnapshot;
      const read = jest.spyOn(evidence, 'readDailyReportSnapshot');
      if (mode === 'freshness-unavailable') {
        read
          .mockImplementationOnce((...args) => snapshot(...args))
          .mockImplementationOnce((...args) => snapshot(...args))
          .mockRejectedValueOnce(
            new Error('Local freshness read unavailable.'),
          );
      }
      const save = jest.spyOn(persistence, 'persistDailyReportCandidate');
      const send = provider.generate.bind(provider);
      const generate = jest
        .spyOn(provider, 'generate')
        .mockImplementation(async payload => {
          if (mode === 'changed')
            await createRecordRepository(database).put('health_observation', {
              ...reportObservation,
              value: { kind: 'quantity', amount: 91, unit: 'count/min' },
            });
          return send(payload);
        });
      const diagnostic = jest.spyOn(diagnostics, 'providerDiagnostic');
      const route = observeConversationGraph();
      const service = createDailyReportService({
        database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'synthetic-daily-run',
        resolveSelected,
        consent: { authorize },
      });
      const result = await service(reportRequest(controller.signal));
      if (
        mode === 'unsupported' ||
        mode === 'unavailable' ||
        mode === 'refused' ||
        mode === 'wrong-model'
      )
        expect(diagnostic).toHaveBeenCalledWith(
          'daily_report',
          'provider_error',
          mode === 'unsupported'
            ? 'unsupported_capability'
            : mode === 'refused'
              ? 'safety_refusal'
              : 'provider_unavailable',
        );
      expect(read).toHaveBeenCalledTimes(reads);
      expect(generate).toHaveBeenCalledTimes(calls);
      expect(save).toHaveBeenCalledTimes(writes);
      expect(
        await database.execute(
          'SELECT run_id FROM daily_report_historical_bodies',
        ),
      ).toMatchObject({
        rows: writes ? [{ run_id: 'synthetic-daily-run' }] : [],
      });
      expect(
        await database.execute('SELECT identity_key FROM daily_report_heads'),
      ).toMatchObject({
        rows: writes ? [expect.anything()] : [],
      });
      expect(result).toMatchObject(
        writes
          ? {
              status: expected,
              context: {
                provider: {
                  providerId: provider.id,
                  modelId: selected.modelId,
                },
              },
            }
          : { status: 'failed', code: expected },
      );
      expect(authorize).toHaveBeenCalledTimes(
        reads && mode !== 'oversized' ? 1 : 0,
      );
      if (calls) {
        expect(authorize).toHaveBeenCalledWith(
          expect.objectContaining({
            providerId: provider.id,
            recipient: selected.recipient,
            payload: generate.mock.calls[0]![0],
          }),
        );
        expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(
          read.mock.invocationCallOrder[1]!,
        );
        expect(read.mock.invocationCallOrder[1]).toBeLessThan(
          generate.mock.invocationCallOrder[0]!,
        );
      }
      if (writes) {
        expect(read.mock.invocationCallOrder[2]).toBeLessThan(
          save.mock.invocationCallOrder[0]!,
        );
        expect(await service(reportRequest())).toMatchObject({
          status: 'reused',
        });
        expect(resolveSelected).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledTimes(reads);
        expect(generate).toHaveBeenCalledTimes(calls);
      }
      expect(route.graph).toHaveBeenCalledTimes(1);
      expect(route.model).toHaveBeenCalledTimes(calls);
      expect(route.graph.mock.calls[0]?.[0]).toEqual({ phase: 'start' });
      expect(route.steps.get('prepare_daily')).toHaveBeenCalledTimes(1);
      expect(route.steps.get('analyze_daily')).toHaveBeenCalledTimes(
        reads ? 1 : 0,
      );
      expect(route.steps.get('publish_daily')).toHaveBeenCalledTimes(
        writes || mode === 'changed' ? 1 : 0,
      );
      if (writes) {
        route.expectRoute(['prepare_daily', 'analyze_daily'], 'orot-native');
        const publish = route.steps.get('publish_daily')!;
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish.mock.invocationCallOrder[0]).toBeGreaterThan(
          generate.mock.invocationCallOrder[0]!,
        );
        expect(publish.mock.invocationCallOrder[0]).toBeLessThan(
          save.mock.invocationCallOrder[0]!,
        );
      }
    } finally {
      connection.close();
    }
  },
);
