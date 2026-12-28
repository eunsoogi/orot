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
  responsesCutTurn,
  responsesItemDone,
  responsesTurn,
} from '../../../providers/openAiResponses/testSupport/responsesToolTurn';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { isCut, type CutReply } from './cutReply';
import { staySilent, type SilentPoint } from './silentReply';

/** Every outside provider a person can choose for a report. */
export const externalProviders = [
  'chatgpt-plan',
  'openai-api-responses',
  'anthropic-api',
  'gemini-api',
] as const;
/** A plan model that accepts added instructions answers a conversation over
 * its own connection. */
export const steerablePlan = 'chatgpt-plan-steerable';
export type ExternalProvider =
  (typeof externalProviders)[number] | typeof steerablePlan;

/** Answers one wire body with text or a tool call. */
export type ExternalReply = (
  body: string,
  index: number,
) => string | ToolCall | CutReply;

/** The real adapter of each outside provider. Only its native or HTTP transport
 * is synthetic, so no account, key, network or paid model is used. `silent`
 * makes every reply wait before its first output or in the middle. */
export async function createExternalProvider(
  vendor: ExternalProvider,
  reply: ExternalReply,
  silent?: SilentPoint,
): Promise<{
  provider: LanguageModelProvider;
  modelId: string;
  bodies: readonly string[];
  /** Requests that were ended before their reply. */
  cancelled: () => number;
}> {
  const bodies: string[] = [];
  let ended = 0;
  const cancelled = () => ended;
  const cancel = () => {
    ended += 1;
  };
  const answer = (body: string) => reply(body, bodies.push(body) - 1);
  if (vendor === 'chatgpt-plan' || vendor === steerablePlan) {
    const modelId = 'gpt-synthetic';
    const steerable = vendor === steerablePlan;
    return {
      provider: createChatGPTPlanProvider({
        bridge: syntheticPlanBridge(answer, cancel, silent, steerable),
        issuedClientID: 'synthetic',
        model: {
          slug: modelId,
          displayName: 'Synthetic plan model',
          ...(steerable && { supportsMidTurnSteering: true }),
        },
      }),
      modelId,
      bodies,
      cancelled,
    };
  }
  if (vendor === 'openai-api-responses') {
    const modelId = 'synthetic-responses';
    const { revision } = await voiceSettingsStore.accountStatus();
    const provider = createOpenAiResponsesConversationProvider(
      modelId,
      revision,
      async function* (request, signal) {
        signal?.addEventListener('abort', cancel);
        const next = answer(request.body ?? '');
        const id = `synthetic-${bodies.length}`;
        const call =
          typeof next === 'string' || isCut(next)
            ? undefined
            : responsesCallItem(next);
        const packets = isCut(next)
          ? responsesCutTurn(id, next.text)
          : call
            ? responsesTurn(id, [call], [responsesItemDone(call)])
            : responsesTurn(
                id,
                [
                  {
                    type: 'message',
                    role: 'assistant',
                    status: 'completed',
                    phase: 'final_answer',
                    content: [{ type: 'output_text', text: next }],
                  },
                ],
                halves(String(next)).map(delta => ({
                  type: 'response.output_text.delta',
                  delta,
                })),
              );
        await staySilent(silent, 'first');
        yield* packets.slice(0, 2);
        await staySilent(silent, 'middle');
        yield* packets.slice(2);
      },
    );
    if (!provider) throw new Error('Missing synthetic Responses account.');
    return { provider, modelId, bodies, cancelled };
  }
  const modelId = 'selected-model';
  const wire = (body: string) => {
    const next = answer(body);
    if (isCut(next)) {
      const finish = next.cut === 'window' ? 'window' : 'limited';
      return {
        json: textReply(vendor, next.text, finish),
        frames: textFrames(vendor, halves(next.text), finish),
      };
    }
    return typeof next === 'string'
      ? {
          json: textReply(vendor, next),
          frames: textFrames(vendor, halves(next)),
        }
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
    transport: async (request, signal) => {
      signal?.addEventListener('abort', cancel);
      const { json } = wire(request.body ?? '');
      if (silent) await staySilent(silent, silent);
      return { status: 200, json };
    },
    streamTransport: async function* (request, signal) {
      signal?.addEventListener('abort', cancel);
      const { frames } = wire(request.body ?? '');
      const middle = Math.ceil(frames.length / 2);
      await staySilent(silent, 'first');
      yield { type: 'open' };
      yield* frames.slice(0, middle).map(streamFrame);
      await staySilent(silent, 'middle');
      yield* frames.slice(middle).map(streamFrame);
      yield { type: 'end' };
    },
  });
  return { provider, modelId, bodies, cancelled };
}

/** Two parts, so a reply can stop in the middle of its text. */
const halves = (text: string) => {
  const middle = Math.ceil(text.length / 2);
  return [text.slice(0, middle), text.slice(middle)] as const;
};

function syntheticPlanBridge(
  answer: (body: string) => ReturnType<ExternalReply>,
  cancel: () => void,
  silent?: SilentPoint,
  steerable = false,
): ChatGPTPlanNativeBridge {
  const listeners = new Set<(event: ChatGPTPlanNativeEvent) => void>();
  const emit = (event: ChatGPTPlanNativeEvent) => {
    for (const listener of listeners) listener(event);
  };
  const respond: ChatGPTPlanNativeBridge['startResponse'] = async (
    requestId,
    _account,
    request,
  ) => {
    const next = answer(JSON.stringify(request));
    if (isCut(next)) {
      emit({ requestId, type: 'text_delta', text: next.text });
      emit({
        requestId,
        type: 'failed',
        error: { kind: 'incomplete', reason: 'max_output_tokens' },
      });
      return;
    }
    const text = typeof next === 'string' ? next : '';
    const toolCalls =
      typeof next === 'string'
        ? []
        : [{ ...next, arguments: JSON.stringify(next.arguments) }];
    await staySilent(silent, 'first');
    if (steerable) emit({ requestId, type: 'steering_ready' });
    if (silent === 'middle' && text) {
      emit({ requestId, type: 'text_delta', text: halves(text)[0] });
      await staySilent(silent, 'middle');
    }
    emit({ requestId, type: 'completed', text, toolCalls });
  };
  return {
    listModels: async () => [],
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    startResponse: steerable
      ? async () => {
          throw new Error('Expected the connection for added instructions.');
        }
      : respond,
    ...(steerable && {
      startSteerableResponse: respond,
      steerResponse: async () => {},
    }),
    cancelResponse: cancel,
  };
}
