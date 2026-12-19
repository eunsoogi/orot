import { mockKeychain } from '../../../providers/apiKey/testSupport/mockApiKeychain';
import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { localVoiceModel } from '../../../voiceSettings/voiceModels';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  streamFrame,
  streamKey,
  textFrames,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { selectDailyReportFacts } from '../dailyReportModel';
import { buildDailyReportModelRequest } from '../dailyReportModelRequest';
import { completeResponse } from '../../../providers/apiKey/wireJson';
import { checkResponseSchemas } from '../../../providers/apiKey/responseSchemaCheck';
import { createDailyReportDeadlineContext } from '../dailyReportDeadline';
import { selectedReportProvider } from '../testSupport/dailyReportFailureStageFixtures';
import { dailyReportFailureMessage } from '../dailyReportFailurePresentation';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import { t } from '../../../i18n';

beforeEach(() => {
  mockKeychain.items.clear();
  mockKeychain.items.set('com.orot.mobile.voice-settings.v1', {
    account: 'voice-settings',
    password: JSON.stringify({
      mode: 'local',
      model: localVoiceModel,
      apiKey: streamKey,
      credentialEpoch: 'a'.repeat(64),
    }),
  });
});
afterEach(() => mockKeychain.items.clear());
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
        ? ([...baseModes, 'explicit-context'] as const)
        : baseModes;
    test.each(modes)('retains exact terminal authority: %s', async mode => {
      const text =
        mode === 'malformed'
          ? '{"indexes":'
          : JSON.stringify({
              indexes: [mode === 'foreign-index-without-analysis' ? 99 : 0],
              ...(mode.endsWith('without-analysis') ? { analysis: null } : {}),
              ...(mode === 'unsupported-analysis'
                ? { analysis: 'not an authorized analysis' }
                : {}),
              ...(mode === 'extra-field-without-analysis'
                ? { unknown: true }
                : {}),
            });
      const limit = mode.startsWith('limit') || mode === 'explicit-context';
      const authorize = jest.fn(async () => 'authorized' as const);
      let sends = 0;
      const send = () => {
        expect(authorize).toHaveBeenCalledTimes(sends + 1);
        sends++;
      };
      const modelId =
        vendor === 'openai-api-responses'
          ? 'synthetic-responses'
          : 'selected-model';
      const claudeMaximum = 23_456;
      const provider =
        vendor === 'openai-api-responses'
          ? createOpenAiResponsesConversationProvider(
              modelId,
              (await voiceSettingsStore.accountStatus()).revision,
              async function* (request) {
                send();
                expect(
                  JSON.parse(request.body ?? '{}').max_output_tokens,
                ).toBeUndefined();
                const id = 'daily-typed-terminal-synthetic';
                yield { type: 'open' };
                yield streamFrame({
                  type: 'response.created',
                  response: { id },
                });
                yield streamFrame({
                  type: limit ? 'response.incomplete' : 'response.completed',
                  response: {
                    id,
                    status: limit ? 'incomplete' : 'completed',
                    output: [
                      {
                        type: 'message',
                        role: 'assistant',
                        status: 'completed',
                        phase: 'final_answer',
                        content: [{ type: 'output_text', text }],
                      },
                    ],
                    ...(limit
                      ? {
                          incomplete_details: { reason: 'max_output_tokens' },
                        }
                      : {}),
                  },
                });
                yield { type: 'end' };
              },
            )!
          : createApiKeyLanguageModelProvider({
              descriptor: apiKeyProviderDescriptor(vendor)!,
              modelId,
              catalogModel: {
                id: modelId,
                displayName: 'Synthetic provider',
                reportOutputMaximum: claudeMaximum,
              },
              credentialCurrent: () => true,
              modelDisplayName: 'Synthetic provider',
              requestKey: async () => streamKey,
              streamTransport: async function* (request) {
                send();
                const wire = JSON.parse(request.body ?? '{}');
                if (vendor === 'anthropic-api')
                  expect(wire.max_tokens).toBe(claudeMaximum);
                else
                  expect(
                    wire.generationConfig?.maxOutputTokens,
                  ).toBeUndefined();
                yield { type: 'open' };
                for (const item of textFrames(
                  vendor,
                  [text],
                  limit ? 'limited' : 'complete',
                ))
                  yield streamFrame(
                    mode === 'explicit-context' &&
                      'type' in item &&
                      item.type === 'message_delta'
                      ? {
                          ...item,
                          delta: {
                            stop_reason: 'model_context_window_exceeded',
                          },
                        }
                      : item,
                  );
                yield { type: 'end' };
              },
            });
      const selected = selectedReportProvider(provider, true, modelId);
      if (selected.status !== 'ready')
        throw new Error('no synthetic model selected');
      const outcome = await selectDailyReportFacts({
        selected,
        consent: { authorize },
        runId: 'synthetic-daily-generation-limit',
        facts: [
          { text: 'Synthetic authorized daily evidence', role: 'evidence' },
        ],
        revalidate: async () => true,
        timeoutMs: null,
        deadlineContext: createDailyReportDeadlineContext(),
        signal: new AbortController().signal,
      });
      expect(sends).toBe(1);
      expect(authorize).toHaveBeenCalledTimes(1);
      if (mode === 'complete' || mode === 'complete-without-analysis')
        expect(outcome).toEqual({
          status: 'selected',
          indexes: [0],
          analysis: [],
        });
      if (mode === 'explicit-context')
        expect(outcome).toEqual({ status: 'failed', code: 'budget_exceeded' });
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
        mode === 'unsupported-analysis' ||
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
