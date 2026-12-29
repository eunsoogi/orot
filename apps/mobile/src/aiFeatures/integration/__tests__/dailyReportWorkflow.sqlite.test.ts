import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import * as evidence from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { observeConversationGraph } from '../../../ragConversation/testSupport/observeConversationGraph';
import * as diagnostics from '../../../providers/diagnostics';
import * as persistence from '../dailyReportCandidatePersistence';
import { createDailyReportService } from '../dailyReportService';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';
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
  ['approved', 5, 1, 1, 'completed'],
  ['freshness-unavailable', 8, 1, 1, 'completed'],
  ['denied', 2, 0, 0, 'consent_required'],
  ['cancelled', 2, 0, 0, 'cancelled'],
  ['malformed', 4, 1, 0, 'malformed_output'],
  ['changed', 4, 1, 0, 'source_unconfirmed_after_dispatch'],
  ['refused', 3, 1, 0, 'provider_refused'],
  ['oversized', 2, 0, 0, 'budget_exceeded'],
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
          text: JSON.stringify({
            type: 'result',
            value: { indexes: [mode === 'malformed' ? 999 : 0] },
          }),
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
      const consent = dailyTestConsent(async () => {
        if (mode === 'cancelled') controller.abort();
        return mode === 'denied'
          ? ('renewal_required' as const)
          : ('authorized' as const);
      });
      const { authorize } = consent;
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
        consent,
      });
      const result = await service(reportRequest(controller.signal));
      if (
        mode === 'unsupported' ||
        mode === 'unavailable' ||
        mode === 'wrong-model'
      )
        expect(diagnostic).toHaveBeenCalledWith(
          'daily_report',
          'provider_error',
          mode === 'unsupported'
            ? 'unsupported_capability'
            : 'provider_unavailable',
        );
      if (mode === 'refused')
        expect(diagnostic).toHaveBeenCalledWith(
          'daily_report',
          'workflow',
          'safety_refusal',
        );
      expect(read).toHaveBeenCalledTimes(reads);
      expect(generate).toHaveBeenCalledTimes(calls);
      expect(save).toHaveBeenCalledTimes(writes);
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
        mode === 'freshness-unavailable'
          ? 2
          : reads && mode !== 'oversized'
            ? 1
            : 0,
      );
      if (calls) {
        expect(authorize).toHaveBeenCalledWith(
          expect.objectContaining({
            providerId: provider.id,
            recipient: selected.recipient,
            payload: generate.mock.calls[0]![0],
          }),
        );
        const sendOrder = generate.mock.invocationCallOrder[0]!;
        const consentOrder = authorize.mock.invocationCallOrder.at(-1)!;
        expect(consentOrder).toBeLessThan(sendOrder);
        expect(
          read.mock.invocationCallOrder.some(
            order => order > consentOrder && order < sendOrder,
          ),
        ).toBe(true);
      }
      if (writes) {
        expect(read.mock.invocationCallOrder.at(-1)).toBeLessThan(
          save.mock.invocationCallOrder[0]!,
        );
        expect(await service(reportRequest())).toMatchObject({
          status: 'reused',
        });
        expect(resolveSelected).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledTimes(reads);
        expect(generate).toHaveBeenCalledTimes(calls);
      }
      // Preflight selection failures never run a report graph. A failed
      // pre-dispatch proof may open another graph but cannot resend the model.
      expect(route.graph).toHaveBeenCalledTimes(
        !reads ? 0 : mode === 'freshness-unavailable' ? 2 : 1,
      );
      expect(route.model).toHaveBeenCalledTimes(calls);
      if (reads) {
        const graphOrder = route.graph.mock.invocationCallOrder.at(-1)!;
        const nodes = [
          'checkpointStart',
          'prepareResponder',
          'invokeResponder',
        ];
        let previous = graphOrder;
        for (const name of nodes) {
          const step = route.steps.get(name)!;
          expect(step).toHaveBeenCalledTimes(1);
          const order = step.mock.invocationCallOrder[0]!;
          expect(order).toBeGreaterThan(previous);
          previous = order;
        }
        if (calls) {
          expect(route.model.mock.invocationCallOrder[0]).toBeGreaterThan(
            previous,
          );
          expect(
            route.model.mock.contexts.map(model =>
              (model as { _llmType(): string })._llmType(),
            ),
          ).toEqual(['orot-native']);
        }
      }
      if (writes) {
        const published = diagnostic.mock.calls.findIndex(
          args => args.join(',') === 'daily_report,validation,completed',
        );
        expect(published).toBeGreaterThanOrEqual(0);
        const publishOrder = diagnostic.mock.invocationCallOrder[published]!;
        expect(publishOrder).toBeGreaterThan(
          generate.mock.invocationCallOrder[0]!,
        );
        expect(publishOrder).toBeLessThan(save.mock.invocationCallOrder[0]!);
      }
    } finally {
      connection.close();
    }
  },
);
