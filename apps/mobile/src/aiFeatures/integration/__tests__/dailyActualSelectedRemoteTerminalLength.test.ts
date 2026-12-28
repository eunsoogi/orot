import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { createDailyReportIdentity } from '@orot/domain';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyTerminalAdapterFixture } from '../testSupport/dailyTerminalAdapterFixture';
import { createDailyReportService } from '../dailyReportService';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import {
  prepareReportDatabase,
  reportRequest,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';
import { buildDailyReportModelRequest } from '../dailyReportModelRequest';
import { completeResponse } from '../../../providers/apiKey/wireJson';
import { checkResponseSchemas } from '../../../providers/apiKey/responseSchemaCheck';
import { selectedReportProvider } from '../testSupport/dailyReportFailureStageFixtures';
import { dailyReportFailureMessage } from '../dailyReportFailurePresentation';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import { t } from '../../../i18n';

connectResponsesAccount();
afterEach(() => jest.restoreAllMocks());
describe.each(['openai-api-responses', 'anthropic-api', 'gemini-api'] as const)(
  'stock Daily selector through %s',
  vendor => {
    const baseModes = [
      'complete',
      'complete-without-analysis',
      'unsupported-analysis',
      'extra-field-without-analysis',
      'foreign-index-without-analysis',
      'limit',
      'limit-without-analysis',
      'malformed',
    ] as const;
    const modes =
      vendor === 'anthropic-api'
        ? ([...baseModes, 'explicit-context', 'size-http'] as const)
        : vendor === 'openai-api-responses'
          ? ([...baseModes, 'size-http', 'size-stream'] as const)
          : baseModes;
    test.each(modes)('retains exact terminal authority: %s', async mode => {
      const text =
        mode === 'malformed'
          ? '{"type":"result","value":{"indexes":'
          : JSON.stringify({
              type: 'result',
              value: {
                indexes: [mode === 'foreign-index-without-analysis' ? 99 : 0],
                ...(mode.endsWith('without-analysis')
                  ? { analysis: null }
                  : {}),
                ...(mode === 'unsupported-analysis'
                  ? { analysis: 'not an authorized analysis' }
                  : {}),
                ...(mode === 'extra-field-without-analysis'
                  ? { unknown: true }
                  : {}),
              },
            });
      const limit = mode.startsWith('limit') || mode === 'explicit-context';
      // Both adapter transport paths are strictly in-memory. Even an
      // unexpected global web request cannot leave this synthetic fixture.
      const blockedFetch = jest
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(
          new Error('Network forbidden in synthetic report test'),
        );
      const authorize = jest.fn(
        async (_request: OutboundProcessingRequest) => 'authorized' as const,
      );
      let sends = 0;
      const send = () => {
        expect(authorize).toHaveBeenCalledTimes(sends + 1);
        sends++;
      };
      const { modelId, provider } = await createDailyTerminalAdapterFixture(
        vendor,
        mode,
        text,
        limit,
        send,
      );
      const selected = selectedReportProvider(provider, true, modelId);
      if (selected.status !== 'ready')
        throw new Error('no synthetic model selected');
      const outcome = await withReopenableDatabase(async connection => {
        await prepareReportDatabase(connection.database);
        const service = createDailyReportService({
          database: connection.database,
          resolveSelected: async () => selected,
          consent: dailyTestConsent(authorize),
          now: () => '2035-01-01T12:00:00Z',
          createRunId: () => 'synthetic-daily-generation-limit',
        });
        const result = await service(reportRequest());
        const success =
          mode === 'complete' ||
          mode === 'complete-without-analysis' ||
          // Nothing asked for it, and it changes nothing.
          mode === 'unsupported-analysis';
        expect(
          (
            await connection.database.execute(
              'SELECT active_run_id FROM daily_report_heads',
            )
          ).rows,
        ).toHaveLength(success ? 1 : 0);
        if (success && result.status === 'completed') {
          connection.reopen();
          expect(
            await createDailyReportStorage(connection.database).lookup(
              createDailyReportIdentity('2035-01-01', 'UTC'),
            ),
          ).toMatchObject({ status: 'saved', report: result.report });
        }
        return result;
      });
      expect(blockedFetch).not.toHaveBeenCalled();
      // Only a generation/output length cutoff is asked for once more.
      expect(sends).toBe(mode.startsWith('limit') ? 2 : 1);
      expect(authorize).toHaveBeenCalledTimes(sends);
      if (mode === 'complete-without-analysis') {
        const approved = authorize.mock.calls[0]![0].payload;
        expect(approved.responseFormat?.name).toBe('task_response');
        const raw = completeResponse(
          { text, toolCalls: [], finishReason: 'complete' },
          approved,
        );
        expect(checkResponseSchemas(raw, approved)).toMatchObject({
          ok: false,
          error: { code: 'malformed_response' },
        });
      }
      if (
        mode === 'complete' ||
        mode === 'complete-without-analysis' ||
        mode === 'unsupported-analysis'
      )
        expect(outcome).toMatchObject({
          status: 'completed',
          report: {
            observations: [
              expect.objectContaining({
                sourceReferences: [
                  {
                    source: 'health_observation',
                    recordId: reportObservation.id,
                  },
                ],
              }),
            ],
          },
        });
      if (mode === 'explicit-context' || mode.startsWith('size-')) {
        expect(outcome).toEqual({ status: 'failed', code: 'budget_exceeded' });
        expect(dailyReportFailureMessage('budget_exceeded', false)).toBe(
          t('dailyReport.failure.contextBudget'),
        );
      }
      if (mode.startsWith('limit')) {
        expect(outcome).toEqual({
          status: 'failed',
          code: 'provider_output_length',
        });
        expect(dailyReportFailureMessage('provider_output_length', false)).toBe(
          t('ragConversation.failureOutputLength'),
        );
        expect(
          dailyReportConversationFailure('provider_output_length'),
        ).toEqual({ status: 'failure', kind: 'provider_output_length' });
        expect(getRagConversationFailureCopy('provider_output_length')).toBe(
          t('ragConversation.failureOutputLength'),
        );
      }
      if (
        mode === 'malformed' ||
        mode === 'extra-field-without-analysis' ||
        mode === 'foreign-index-without-analysis'
      ) {
        expect(outcome.status).toBe('failed');
        expect(outcome).not.toMatchObject({ code: 'provider_output_length' });
      }
      console.log(
        'OROT_DAILY_TRUSTED_LENGTH',
        JSON.stringify({
          vendor,
          mode,
          status: outcome.status,
          code: 'code' in outcome ? outcome.code : undefined,
          sends,
        }),
      );
    });
  },
);

test('an unmarked request cannot remove an optional null by copying the Daily schema', () => {
  const request = buildDailyReportModelRequest({
    facts: [{ text: 'Synthetic authorized fact' }],
    selected: { provider: { capabilities: { structuredOutput: true } } },
  });
  const terminal = completeResponse(
    {
      text: '{"indexes":[0],"analysis":null}',
      finishReason: 'complete',
      toolCalls: [],
    },
    request,
  );
  expect(terminal).toMatchObject({
    ok: true,
    value: { structuredOutput: { indexes: [0], analysis: null } },
  });
  expect(checkResponseSchemas(terminal, request)).toMatchObject({
    ok: false,
    error: { code: 'malformed_response' },
  });
});
