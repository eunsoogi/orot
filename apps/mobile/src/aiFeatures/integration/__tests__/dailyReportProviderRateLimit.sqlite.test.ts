import { providerFailure, providerSuccess } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import {
  prepareReportDatabase,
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
] as const)(
  'Daily keeps the terminal %s outcome without a save or retry',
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
        kind: expected,
      });
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledTimes(Number(!streaming));
      expect(stream).toHaveBeenCalledTimes(Number(streaming));
      expect(
        (await database.execute('SELECT result_json FROM symptom_summary_runs'))
          .rows,
      ).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  },
);
