import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
  type ProviderResult,
  type ToolCall,
} from '@orot/model-runtime';
import type { OverviewDailyReportLookup } from '../../../conversationTools/overviewDailyReportView';
import {
  createApiKeyLanguageModelProvider,
  type ApiKeyProviderOptions,
} from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import type { ApiHttpRequest } from '../../../providers/apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  textFrames,
  textReply,
  toolReply,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { appleFoundationModelsProvider } from '../../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import type { dispatchConversationFileSend } from '../../../ragConversation/dispatchConversationFileSend';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import type { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { apple } from './featureServiceFixtures';

/** The three kinds of model a person can choose in Conversation. */
export const fileTurnModels = [
  'on-device',
  'cloud taking documents',
  'cloud without documents',
] as const;
export type FileTurnModel = (typeof fileTurnModels)[number];

/** A grounded answer. With no citation the workflow has nothing to validate. */
export const fileReply = (
  citations: readonly string[] = ['e1'],
  answerKind: 'grounded' | 'conversation' = 'grounded',
) =>
  JSON.stringify({
    type: 'result',
    value: { answerKind, answer: 'The note lists 37 items.' },
    citations,
  });

/** The model first asks for other records, which this turn does not cover. */
export const readOtherRecords: ToolCall = {
  id: 'call-1',
  name: 'local-personal-records',
  arguments: { query: 'items' },
};

export const tooLong = Symbol('context limit');
type Reply = string | ToolCall | typeof tooLong;

export type FileTurnHooks = {
  /** A legacy cached model may have no declared output maximum. */
  readonly missingDeclaredOutputMaximum?: boolean;
  readonly metadataOwner?: Pick<
    ApiKeyProviderOptions,
    'requestKey' | 'credentialCurrent' | 'resolveDeclaredOutputMaximum'
  >;
  /** Runs as each model request arrives. The model replies once it is done. */
  onRequest?: (index: number) => void | Promise<void>;
  /** Answer text, a tool call that makes the workflow ask again, or a request
   * the model refuses because it is longer than its context window. */
  reply?: (index: number) => Reply;
  /** Shares one source registry between the turn and its session options. */
  registry?: LocalEvidenceReferenceRegistry;
  /** Observes the workflow of the turn. */
  ragRunner?: typeof runRagConversationTurn;
  /** Use the real selected-recipient/consent owner for mounted Settings tests. */
  filePorts?: Parameters<typeof dispatchConversationFileSend>[0]['ports'];
  /** The saved Daily Reports, for a conversation that has some. */
  overviewDailyReport?: OverviewDailyReportLookup;
};

/** Records what each model would receive. No network, account or real model. */
export function syntheticFileModel(kind: FileTurnModel, hooks: FileTurnHooks) {
  /** The serialized request exactly as it would leave this process. */
  const requests: string[] = [];
  const toolNames: string[][] = [];
  const next = async (
    body: string,
    tools: readonly { name: string }[] = [],
  ) => {
    const index = requests.push(body) - 1;
    toolNames.push(tools.map(tool => tool.name).sort());
    await hooks.onRequest?.(index);
    return hooks.reply?.(index) ?? fileReply();
  };
  if (kind === 'cloud taking documents') {
    const descriptor = apiKeyProviderDescriptor('anthropic-api')!;
    const received = (request: ApiHttpRequest) => {
      const body = request.body ?? '';
      return next(body, JSON.parse(body).tools);
    };
    const refusal = {
      type: 'error',
      error: { type: 'invalid_request_error', message: 'prompt is too long' },
    };
    const wire = (reply: string | ToolCall) =>
      typeof reply === 'string'
        ? {
            json: textReply('anthropic-api', reply),
            frames: textFrames('anthropic-api', [reply]),
          }
        : toolReply('anthropic-api', reply);
    const modelId = 'claude-synthetic';
    const provider = createApiKeyLanguageModelProvider({
      descriptor,
      modelId,
      catalogModel: {
        id: modelId,
        displayName: 'Synthetic',
        directPhoto: true,
        ...(!hooks.missingDeclaredOutputMaximum && {
          reportOutputMaximum: 23_456,
        }),
      },
      modelDisplayName: 'Synthetic',
      requestKey: async () => 'synthetic-key',
      ...hooks.metadataOwner,
      transport: async request => {
        const reply = await received(request);
        return reply === tooLong
          ? { status: 400, json: refusal }
          : { status: 200, json: wire(reply).json };
      },
      async *streamTransport(request) {
        const reply = await received(request);
        if (reply === tooLong) {
          yield {
            type: 'httpError',
            status: 400,
            body: JSON.stringify(refusal),
          };
          return;
        }
        for (const frame of wire(reply).frames) yield streamFrame(frame);
        yield { type: 'end' };
      },
    });
    return { provider, modelId, requests, toolNames };
  }
  const respond = async (
    request: LanguageModelRequest,
  ): Promise<ProviderResult<LanguageModelResponse>> => {
    const reply = await next(JSON.stringify(request), request.tools);
    if (reply === tooLong)
      return providerFailure({
        code: 'context_limit',
        message: 'Synthetic context limit.',
        retryable: false,
      });
    return providerSuccess(
      typeof reply === 'string'
        ? { text: reply, finishReason: 'complete', toolCalls: [] }
        : { text: '', finishReason: 'tool_calls', toolCalls: [reply] },
    );
  };
  const operations: Pick<LanguageModelProvider, 'generate' | 'stream'> = {
    generate: respond,
    async *stream(request) {
      const result = await respond(request);
      yield result.ok
        ? providerSuccess({ type: 'completed', response: result.value })
        : result;
    },
  };
  if (kind === 'cloud without documents')
    return {
      provider: {
        ...apple.provider,
        ...operations,
        id: 'chatgpt-plan:synthetic:gpt-6-luna',
      },
      modelId: 'gpt-6-luna',
      requests,
      toolNames,
    };
  // Local data admits only the app's own on-device instance.
  jest
    .spyOn(appleFoundationModelsProvider, 'generate')
    .mockImplementation(request => operations.generate(request));
  jest
    .spyOn(appleFoundationModelsProvider, 'stream')
    .mockImplementation(request => operations.stream!(request));
  return {
    provider: appleFoundationModelsProvider,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    requests,
    toolNames,
  };
}
