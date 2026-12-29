import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { appleRequestPieces } from '../../../providers/apple/contextTokenCounter';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  streamFrame,
  streamKey,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { streamFromReplies } from '../../../providers/apiKey/testSupport/streamFromReplies';
import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../../voiceSettings/voiceConsentIdentity';

/** One model reply before any adapter reads it: text, tool calls, or both. */
export type SyntheticVisitReply = {
  readonly text?: string;
  readonly calls?: readonly { readonly name: string; readonly args: unknown }[];
};
/** API-key kinds use the real adapter. The other kinds replace only the
 * native bridge, which cannot run here. No request leaves the test. */
export const visitModelKinds = [
  'anthropic-api',
  'gemini-api',
  'openai-api-responses',
  'account',
  'private-cloud',
  'on-device',
] as const;
export type VisitModelKind = (typeof visitModelKinds)[number];
export const visitModelId = 'synthetic-visit-model';

type Receive = (offersTools: boolean, wire: unknown) => SyntheticVisitReply;

function anthropicMessage(reply: SyntheticVisitReply, turn: number) {
  return {
    type: 'message',
    role: 'assistant',
    usage: { input_tokens: 7, output_tokens: 3 },
    stop_reason: reply.calls ? 'tool_use' : 'end_turn',
    content: [
      ...(reply.text ? [{ type: 'text', text: reply.text }] : []),
      ...(reply.calls ?? []).map((call, index) => ({
        type: 'tool_use',
        id: `call-${turn}-${index}`,
        name: call.name,
        input: call.args,
      })),
    ],
  };
}

function geminiContent(reply: SyntheticVisitReply, turn: number) {
  const parts = [
    ...(reply.text ? [{ text: reply.text }] : []),
    ...(reply.calls ?? []).map((call, index) => ({
      functionCall: {
        id: `call-${turn}-${index}`,
        name: call.name,
        args: call.args,
      },
    })),
  ];
  return { candidates: [{ content: { parts }, finishReason: 'STOP' }] };
}

function responsesOutput(reply: SyntheticVisitReply, turn: number) {
  return [
    ...(reply.text
      ? [
          {
            type: 'message',
            role: 'assistant',
            phase: reply.calls ? 'commentary' : 'final_answer',
            status: 'completed',
            content: [{ type: 'output_text', text: reply.text }],
          },
        ]
      : []),
    ...(reply.calls ?? []).map((call, index) => ({
      type: 'function_call',
      status: 'completed',
      call_id: `call-${turn}-${index}`,
      name: call.name,
      arguments: JSON.stringify(call.args),
    })),
  ];
}

/** Native guided tools name their period under one tagged field. The same
 * reply is written in the shape that the offered tool describes. */
function offeredArguments(
  request: LanguageModelRequest,
  name: string,
  args: unknown,
) {
  const { window, ...rest } = args as { readonly window?: unknown };
  const schema = request.tools?.find(tool => tool.name === name)?.inputSchema;
  const tagged = Object.hasOwn(Object(schema?.properties), 'period');
  return window === undefined || !tagged
    ? args
    : { ...rest, period: { mode: 'explicit', window } };
}

function bridgeProvider(
  kind: 'account' | 'private-cloud' | 'on-device',
  receive: Receive,
): LanguageModelProvider {
  const local = kind === 'on-device';
  let turn = 0;
  return {
    kind: 'language-model',
    id: local ? APPLE_PROVIDER_ID : `synthetic-${kind}`,
    displayName: 'Synthetic',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: true,
      toolCalling: true,
      processing: local ? 'on-device' : 'remote',
      ...(kind === 'account'
        ? {}
        : {
            nativeToolIntegerMinimum: true,
            nativeVisitToolGuidance: true,
            canonicalHealthPrompt: true,
          }),
      ...(kind === 'private-cloud'
        ? { analysisContinuationContext: 'compact' }
        : {}),
      ...(local ? { contextWindowTokens: 8192 } : {}),
    },
    ...(local
      ? {
          contextTokenCounter: {
            requestPieces: appleRequestPieces,
            countPieces: async (pieces: unknown[]) => pieces.map(() => 8),
          },
          // The real bridge answers this once the finished read is closed.
          retireToolCallback: async () => 'drained' as const,
        }
      : {}),
    async generate(request: LanguageModelRequest) {
      const reply = receive(Boolean(request.tools?.length), request);
      turn += 1;
      const structuredOutput =
        reply.text && !reply.calls ? JSON.parse(reply.text) : undefined;
      return providerSuccess({
        text: reply.text ?? '',
        finishReason: reply.calls ? 'tool_calls' : 'complete',
        toolCalls: (reply.calls ?? []).map((call, index) => ({
          id: `call-${turn}-${index}`,
          name: call.name,
          arguments: offeredArguments(request, call.name, call.args),
        })),
        ...(structuredOutput ? { structuredOutput } : {}),
      } as LanguageModelResponse);
    },
  } as unknown as LanguageModelProvider;
}

export function syntheticVisitProvider(
  kind: VisitModelKind,
  receive: Receive,
): LanguageModelProvider {
  if (kind === 'account' || kind === 'private-cloud' || kind === 'on-device')
    return bridgeProvider(kind, receive);
  let turn = 0;
  const wireReply = (request: { readonly body?: string }) => {
    const wire = JSON.parse(request.body ?? '{}');
    turn += 1;
    return receive(Boolean(wire.tools?.length), wire);
  };
  if (kind === 'openai-api-responses') {
    jest
      .spyOn(voiceSettingsStore, 'accountRevisionMatches')
      .mockReturnValue(true);
    jest
      .spyOn(voiceSettingsStore, 'responsesCredentials')
      .mockResolvedValue(streamKey);
    jest.spyOn(apiCredentialMutation, 'capture').mockReturnValue(() => true);
    jest.spyOn(apiCredentialMutation, 'subscribe').mockReturnValue(() => {});
    return createOpenAiResponsesConversationProvider(
      visitModelId,
      7,
      async function* (request) {
        const output = responsesOutput(wireReply(request), turn);
        const id = `response-${turn}`;
        yield { type: 'open' };
        yield streamFrame({ type: 'response.created', response: { id } });
        yield streamFrame({
          type: 'response.completed',
          response: { id, status: 'completed', output },
        });
        yield { type: 'end' };
      },
    )!;
  }
  return createApiKeyLanguageModelProvider({
    descriptor: apiKeyProviderDescriptor(kind)!,
    modelId: visitModelId,
    modelDisplayName: 'Synthetic',
    credentialCurrent: () => true,
    requestKey: async () => streamKey,
    catalogModel: {
      id: visitModelId,
      displayName: 'Synthetic',
      reportOutputMaximum: 12_345,
    },
    streamTransport: streamFromReplies(async request => {
      const reply = wireReply(request);
      return {
        status: 200,
        json:
          kind === 'anthropic-api'
            ? anthropicMessage(reply, turn)
            : geminiContent(reply, turn),
      };
    }),
  });
}
