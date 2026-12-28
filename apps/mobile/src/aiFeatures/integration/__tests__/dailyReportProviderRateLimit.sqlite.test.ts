import { providerFailure, providerSuccess } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
  reportService,
} from '../testSupport/dailyReportFailureStageFixtures';

test.each([
  ['buffered', 'rate_limited', false, false, 'provider_rate_limited'],
  ['early stream', 'rate_limited', true, false, 'provider_rate_limited'],
  ['partial stream', 'rate_limited', true, true, 'provider_rate_limited'],
  ['untyped 429', 'untyped', false, false, 'provider_unavailable'],
  ['provider context', 'context_limit', false, false, 'budget_exceeded'],
  [
    'output length',
    'output_length_limit',
    true,
    true,
    'provider_output_length',
  ],
  ['provider refusal', 'safety_refusal', true, true, 'provider_refused'],
  [
    'unrelated partial outage',
    'provider_unavailable',
    true,
    true,
    'partial_stream',
  ],
] as const)(
  'Daily keeps the terminal %s outcome without a save, and only a cut reply is asked for once more',
  async (_, code, streaming, partial, expected) => {
    const sqlite = openSqliteTestDatabase(':memory:');
    try {
      const { database } = sqlite;
      await prepareReportDatabase(database);
      const provider = reportProvider();
      if (streaming)
        Object.assign(provider, {
          capabilities: { ...provider.capabilities, streaming: true },
        });
      const generate = jest.spyOn(provider, 'generate');
      const stream = jest.spyOn(provider, 'stream');
      if (code === 'untyped') {
        generate.mockRejectedValue(
          Object.assign(new Error('Synthetic HTTP 429 text'), {
            code: 'rate_limited',
          }),
        );
      } else {
        const failure = providerFailure({
          code,
          message: 'Synthetic private transport detail',
          retryable: code === 'rate_limited',
        });
        if (streaming)
          stream.mockImplementation(async function* () {
            if (partial)
              yield providerSuccess({ type: 'text_delta' as const, text: '{' });
            yield failure;
          });
        else generate.mockResolvedValue(failure);
      }
      const authorize = jest.fn(async () => 'authorized' as const);
      const service = reportService(database, provider, {
        remoteProcessing: true,
        authorize,
      });
      expect(await service(reportRequest())).toEqual({
        status: 'failed',
        code: expected,
      });
      expect(dailyReportConversationFailure(expected)).toEqual({
        status: 'failure',
        kind: expected === 'partial_stream' ? 'provider_unavailable' : expected,
      });
      const requests = code === 'output_length_limit' ? 2 : 1;
      expect(authorize).toHaveBeenCalledTimes(requests);
      expect(generate).toHaveBeenCalledTimes(streaming ? 0 : requests);
      expect(stream).toHaveBeenCalledTimes(streaming ? requests : 0);
      expect(
        (await database.execute('SELECT result_json FROM symptom_summary_runs'))
          .rows,
      ).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  },
);

test.each([
  'explicit retry',
  'cancel during response',
  'deny next consent',
] as const)(
  'a mixed owned Daily day preserves authority and storage on %s',
  async mode => {
    const sqlite = openSqliteTestDatabase(':memory:');
    try {
      const { database } = sqlite;
      await prepareReportDatabase(database);
      const weightId = 'synthetic-mixed-weight';
      await createRecordRepository(database).put('health_observation', {
        ...reportObservation,
        id: weightId,
        concept: 'body_mass',
        value: { kind: 'quantity', amount: 72, unit: 'kg' },
      });
      const model = reportProvider('{"indexes":[0,1]}');
      const authorize = jest.fn<Promise<'authorized' | 'renewal_required'>, []>(
        async () => 'authorized',
      );
      const controller = new AbortController();
      const generate = jest
        .spyOn(model, 'generate')
        .mockImplementationOnce(async () => {
          if (mode === 'cancel during response') controller.abort(null);
          return providerFailure({
            code: 'rate_limited',
            message: 'Synthetic provider busy',
            retryable: true,
          });
        });
      let requestIds = 0;
      const service = reportService(database, model, {
        remoteProcessing: true,
        authorize,
        createRunId: () => 'synthetic-rate-recovery-' + ++requestIds,
      });
      const listRuns = async () =>
        (await database.execute('SELECT id FROM symptom_summary_runs')).rows;
      const result = await service(reportRequest(controller.signal));
      expect(await listRuns()).toHaveLength(0);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(authorize).toHaveBeenCalledTimes(1);
      if (mode === 'cancel during response') {
        expect(result).toEqual({ status: 'failed', code: 'cancelled' });
        return;
      }
      expect(result).toEqual({
        status: 'failed',
        code: 'provider_rate_limited',
      });
      if (mode === 'deny next consent')
        authorize.mockResolvedValueOnce('renewal_required');
      const retry = await service(reportRequest());
      expect(authorize).toHaveBeenCalledTimes(2);
      if (mode === 'deny next consent') {
        expect(retry).toEqual({ status: 'failed', code: 'consent_required' });
        expect(generate).toHaveBeenCalledTimes(1);
        expect(await listRuns()).toHaveLength(0);
        return;
      }
      if (retry.status !== 'completed')
        throw new Error('The explicit retry did not complete.');
      expect(generate).toHaveBeenCalledTimes(2);
      expect(await listRuns()).toHaveLength(1);
      expect(
        retry.report.observations.flatMap(row => row.sourceReferences),
      ).toEqual(
        expect.arrayContaining([
          { source: 'health_observation', recordId: reportObservation.id },
          { source: 'health_observation', recordId: weightId },
        ]),
      );
    } finally {
      sqlite.close();
    }
  },
);
