import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
  type ChatGPTPlanNativeEvent,
} from '@orot/provider-openai';
import type { LanguageModelProvider, ToolCall } from '@orot/model-runtime';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  streamFrame,
  streamKey,
  textFrames,
  textReply,
  toolReply,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import {
  responsesCallItem,
  responsesItemDone,
  responsesTurn,
} from '../../../providers/openAiResponses/testSupport/responsesToolTurn';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';

/** Every outside provider a person can choose for a report. */
export const externalProviders = [
  'chatgpt-plan',
  'openai-api-responses',
  'anthropic-api',
  'gemini-api',
] as const;
export type ExternalProvider = (typeof externalProviders)[number];

/** Answers one wire body with text or a tool call. */
export type ExternalReply = (body: string, index: number) => string | ToolCall;

/** The real adapter of each outside provider. Only its native or HTTP transport
 * is synthetic, so no account, key, network or paid model is used. */
export async function createExternalProvider(
  vendor: ExternalProvider,
  reply: ExternalReply,
): Promise<{
  provider: LanguageModelProvider;
  modelId: string;
  bodies: readonly string[];
}> {
  const bodies: string[] = [];
  const answer = (body: string) => reply(body, bodies.push(body) - 1);
  if (vendor === 'chatgpt-plan') {
    const modelId = 'gpt-synthetic';
    return {
      provider: createChatGPTPlanProvider({
        bridge: syntheticPlanBridge(answer),
        issuedClientID: 'synthetic',
        model: { slug: modelId, displayName: 'Synthetic plan model' },
      }),
      modelId,
      bodies,
    };
  }
  if (vendor === 'openai-api-responses') {
    const modelId = 'synthetic-responses';
    const { revision } = await voiceSettingsStore.accountStatus();
    const provider = createOpenAiResponsesConversationProvider(
      modelId,
      revision,
      async function* (request) {
        const next = answer(request.body ?? '');
        const id = `synthetic-${bodies.length}`;
        if (typeof next !== 'string') {
          const item = responsesCallItem(next);
          yield* responsesTurn(id, [item], [responsesItemDone(item)]);
          return;
        }
        yield* responsesTurn(id, [
          {
            type: 'message',
            role: 'assistant',
            status: 'completed',
            phase: 'final_answer',
            content: [{ type: 'output_text', text: next }],
          },
        ]);
      },
    );
    if (!provider) throw new Error('Missing synthetic Responses account.');
    return { provider, modelId, bodies };
  }
  const modelId = 'selected-model';
  const wire = (body: string) => {
    const next = answer(body);
    return typeof next === 'string'
      ? { json: textReply(vendor, next), frames: textFrames(vendor, [next]) }
      : toolReply(vendor, next);
  };
  const provider = createApiKeyLanguageModelProvider({
    descriptor: apiKeyProviderDescriptor(vendor)!,
    modelId,
    catalogModel: {
      id: modelId,
      displayName: 'Synthetic provider',
      reportOutputMaximum: 23_456,
    },
    credentialCurrent: () => true,
    modelDisplayName: 'Synthetic provider',
    requestKey: async () => streamKey,
    transport: async request => ({
      status: 200,
      json: wire(request.body ?? '').json,
    }),
    streamTransport: async function* (request) {
      yield { type: 'open' };
      for (const frame of wire(request.body ?? '').frames)
        yield streamFrame(frame);
      yield { type: 'end' };
    },
  });
  return { provider, modelId, bodies };
}

function syntheticPlanBridge(
  answer: (body: string) => string | ToolCall,
): ChatGPTPlanNativeBridge {
  const listeners = new Set<(event: ChatGPTPlanNativeEvent) => void>();
  return {
    listModels: async () => [],
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async startResponse(requestId, _account, request) {
      const next = answer(JSON.stringify(request));
      const text = typeof next === 'string' ? next : '';
      const toolCalls =
        typeof next === 'string'
          ? []
          : [{ ...next, arguments: JSON.stringify(next.arguments) }];
      for (const listener of listeners)
        listener({ requestId, type: 'completed', text, toolCalls });
    },
    cancelResponse() {},
  };
}
