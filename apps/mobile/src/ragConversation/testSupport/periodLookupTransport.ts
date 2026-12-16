import type {
  LanguageModelProvider,
  LanguageModelRequest,
  LanguageModelResponse,
  ToolCall,
} from '@orot/model-runtime';
import {
  AppleFoundationModelsProvider,
  type AppleFoundationModelsNativeBridge,
  type AppleNativeStreamPacket,
} from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import {
  createProvider,
  FakeBridge,
} from '../../../../../packages/provider-openai/__tests__/tool-calling.test-support';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import {
  syntheticApiHttp,
  jsonBody,
  syntheticAnthropicKey,
  syntheticGeminiKey,
} from '../../providers/apiKey/testSupport/syntheticApiHttp';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { reply } from './streamedEvidenceFixture';

export const routes = [
  'ChatGPT',
  'Claude',
  'Gemini',
  'Apple Intelligence',
  'Private Cloud Compute',
] as const;
export type Route = (typeof routes)[number];
const answer = reply('grounded', ['evidence']);

/** Exercise real provider conversion. Only the HTTP and native endpoints
 * are scripted, and assertions see request bodies without HTTP headers. */
export function periodLookupTransport(
  route: Route,
  calls: readonly ToolCall[],
): { provider: LanguageModelProvider; wires: () => readonly unknown[] } {
  if (route === 'ChatGPT') {
    const bridge = new FakeBridge(async (requestId, target, index) => {
      const call = calls[index];
      if (call) {
        target.emit({
          requestId,
          type: 'completed',
          text: '',
          toolCalls: [{ ...call, arguments: JSON.stringify(call.arguments) }],
        });
      } else {
        target.emit({ requestId, type: 'text_delta', text: answer.text });
        target.emit({ requestId, type: 'completed', text: answer.text });
      }
    });
    return {
      provider: createProvider(bridge),
      wires: () => bridge.started.map(entry => entry.request),
    };
  }
  if (route === 'Apple Intelligence' || route === 'Private Cloud Compute') {
    const native = new FakeNativeBridge();
    const sent: ReturnType<typeof serializeAppleRequest>[] = [];
    const receive = (request: LanguageModelRequest): LanguageModelResponse => {
      const call = calls[sent.length];
      sent.push(serializeAppleRequest(request));
      return call
        ? { text: '', finishReason: 'tool_calls', toolCalls: [call] }
        : answer;
    };
    const bridge: AppleFoundationModelsNativeBridge = {
      getAvailability: () => native.getAvailability(),
      cancel: id => native.cancel(id),
      async generate(request) {
        return receive(request);
      },
      async *stream(request): AsyncGenerator<AppleNativeStreamPacket> {
        yield { type: 'completed', response: receive(request) };
      },
    };
    return {
      provider: new AppleFoundationModelsProvider(
        bridge,
        route === 'Apple Intelligence' ? 'on-device' : 'private-cloud-compute',
      ),
      wires: () => sent,
    };
  }
  const claude = route === 'Claude';
  const http = syntheticApiHttp(
    ...[...calls, undefined].map(call => ({
      status: 200,
      json: claude
        ? {
            type: 'message',
            stop_reason: call ? 'tool_use' : 'end_turn',
            content: [
              call
                ? {
                    type: 'tool_use',
                    id: call.id,
                    name: call.name,
                    input: call.arguments,
                  }
                : { type: 'text', text: answer.text },
            ],
          }
        : {
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  role: 'model',
                  parts: [
                    call
                      ? {
                          functionCall: {
                            name: call.name,
                            id: call.id,
                            args: call.arguments,
                          },
                        }
                      : { text: answer.text },
                  ],
                },
              },
            ],
          },
    })),
  );
  const provider = createApiKeyLanguageModelProvider({
    descriptor: apiKeyProviderDescriptor(
      claude ? 'anthropic-api' : 'gemini-api',
    )!,
    modelId: 'synthetic-model',
    modelDisplayName: 'Synthetic',
    requestKey: async () =>
      claude ? syntheticAnthropicKey : syntheticGeminiKey,
    transport: http.transport,
    streamTransport: () => {
      throw new Error('Unexpected stream');
    },
  });
  return { provider, wires: () => http.requests.map(jsonBody) };
}
