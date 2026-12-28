import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  streamFrame,
  streamKey,
  textFrames,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';

/** Exercise the real adapter with both transports trapped inside this test. */
export async function createDailyTerminalAdapterFixture(
  vendor: 'openai-api-responses' | 'anthropic-api' | 'gemini-api',
  mode: string,
  text: string,
  limit: boolean,
  send: () => void,
) {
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
            if (mode === 'size-http') {
              yield {
                type: 'httpError',
                status: 400,
                body: JSON.stringify({
                  error: { code: 'context_length_exceeded' },
                }),
              };
              return;
            }
            const id = 'daily-typed-terminal-synthetic';
            yield { type: 'open' };
            yield streamFrame({
              type: 'response.created',
              response: { id },
            });
            if (mode === 'size-stream') {
              yield streamFrame({
                type: 'error',
                code: 'context_length_exceeded',
              });
              yield { type: 'end' };
              return;
            }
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
          transport: async request => {
            send();
            const wire = JSON.parse(request.body ?? '{}');
            if (vendor === 'anthropic-api') {
              expect(wire.max_tokens).toBe(claudeMaximum);
              if (mode === 'size-http')
                return {
                  status: 413,
                  json: { type: 'error', error: { type: 'request_too_large' } },
                };
              return {
                status: 200,
                json: {
                  type: 'message',
                  content: [{ type: 'text', text }],
                  stop_reason:
                    mode === 'explicit-context'
                      ? 'model_context_window_exceeded'
                      : limit
                        ? 'max_tokens'
                        : 'end_turn',
                },
              };
            }
            expect(wire.generationConfig?.maxOutputTokens).toBeUndefined();
            return {
              status: 200,
              json: {
                candidates: [
                  {
                    content: { parts: [{ text }] },
                    finishReason: limit ? 'MAX_TOKENS' : 'STOP',
                  },
                ],
              },
            };
          },
          streamTransport: async function* (request) {
            send();
            const wire = JSON.parse(request.body ?? '{}');
            if (vendor === 'anthropic-api')
              expect(wire.max_tokens).toBe(claudeMaximum);
            else expect(wire.generationConfig?.maxOutputTokens).toBeUndefined();
            if (vendor === 'anthropic-api' && mode === 'size-http') {
              yield {
                type: 'httpError',
                status: 413,
                body: JSON.stringify({
                  type: 'error',
                  error: { type: 'request_too_large' },
                }),
              };
              return;
            }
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
  return { modelId, provider };
}
