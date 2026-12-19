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
    const modes =
      vendor === 'anthropic-api'
        ? (['complete', 'limit', 'malformed', 'explicit-context'] as const)
        : (['complete', 'limit', 'malformed'] as const);
    test.each(modes)('retains exact terminal authority: %s', async mode => {
      const text = mode === 'malformed' ? '{"indexes":' : '{"indexes":[0]}';
      const limit = mode === 'limit' || mode === 'explicit-context';
      const authorize = jest.fn(async () => 'authorized' as const);
      let sends = 0;
      const send = () => {
        expect(authorize).toHaveBeenCalledTimes(sends + 1);
        sends++;
      };
      const provider =
        vendor === 'openai-api-responses'
          ? createOpenAiResponsesConversationProvider(
              'synthetic-responses',
              (await voiceSettingsStore.accountStatus()).revision,
              async function* () {
                send();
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
              modelId: 'selected-model',
              modelDisplayName: 'Synthetic provider',
              requestKey: async () => streamKey,
              streamTransport: async function* () {
                send();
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
      const selected = selectedReportProvider(provider, true);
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
      if (mode === 'complete')
        expect(outcome).toMatchObject({ status: 'selected', indexes: [0] });
      if (mode === 'explicit-context')
        expect(outcome).toEqual({ status: 'failed', code: 'budget_exceeded' });
      if (mode === 'limit') {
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
      if (mode === 'malformed') {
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
