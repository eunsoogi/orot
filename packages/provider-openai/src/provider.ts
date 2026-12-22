import { supportsMidTurnSteering } from './mid-turn-steering';
import {
  eitherAbortSignal,
  providerFailure,
  REMOTE_LOOKUP_ANSWER_WATCHDOG,
  providerSuccess,
  type LanguageModelProvider,
  type ProviderResult,
} from '@orot/model-runtime';
import type { ChatGPTPlanModelDescriptor, ChatGPTPlanNativeBridge } from './native-contract';
import { toProviderError } from './errors';
import { createChatGPTPlanStream } from './stream';
import { CompletedContinuationCache } from './completed-continuation';
import { cancellableStream } from './cancellable-stream';
import { searchPublicWeb } from './public-web-search';
import { registerChatGPTPlanDirectPhoto } from './direct-photo';

let requestSequence = 0;

function createRequestID(): string {
  requestSequence += 1;
  return `orot-chatgpt-${Date.now()}-${requestSequence}`;
}

export interface ChatGPTPlanModel extends ChatGPTPlanModelDescriptor {
  readonly id: string;
}

export interface ChatGPTPlanProviderOptions {
  readonly bridge: ChatGPTPlanNativeBridge;
  readonly issuedClientID: string;
  readonly model: ChatGPTPlanModelDescriptor;
  readonly requestIDFactory?: () => string;
  readonly transportScope?: string;
}

export async function listChatGPTPlanModels(
  bridge: ChatGPTPlanNativeBridge,
  issuedClientID: string,
): Promise<ProviderResult<readonly ChatGPTPlanModel[]>> {
  try {
    const models = await bridge.listModels(issuedClientID);
    if (models.some((model) => !model.slug.trim() || !model.displayName.trim())) {
      return providerFailure({
        code: 'provider_unavailable',
        message: 'ChatGPT returned an invalid model catalog.',
        retryable: false,
      });
    }
    return providerSuccess(
      models.map((model) => ({
        ...model,
        id: `chatgpt-plan:${issuedClientID}:${model.slug}`,
      })),
    );
  } catch (error) {
    return providerFailure(toProviderError(error));
  }
}

export function createChatGPTPlanProvider(
  options: ChatGPTPlanProviderOptions,
): LanguageModelProvider {
  // A new provider lifetime cannot inherit another workflow's remote transport.
  options = { ...options, transportScope: createRequestID() };
  const nextRequestID = options.requestIDFactory ?? createRequestID;
  const continuationsByCallID = new CompletedContinuationCache();
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: `chatgpt-plan:${options.issuedClientID}:${options.model.slug}`,
    displayName: `${options.model.displayName} (ChatGPT plan)`,
    capabilities: {
      inputTypes: ['text'],
      streaming: true,
      structuredOutput: false,
      // The JSON contract travels as a message. Native text deltas still
      // expose its prefix, and closing the iterator cancels that response.
      orderedStructuredStream: true,
      toolCalling: true,
      // Text, reasoning and function-argument deltas are progress.
      lookupAnswerWatchdog: REMOTE_LOOKUP_ANSWER_WATCHDOG,
      orderedConversationPrefix: true,
      toolChoiceNone: true,
      reportsCacheReadStatus: true,
      ...(supportsMidTurnSteering(options) ? { midTurnSteering: true } : {}),
    },
    ...(options.bridge.startPublicWebSearch
      ? ({
          searchPublicWeb: (request, execution) =>
            searchPublicWeb(options, nextRequestID(), request.query, execution?.signal),
        } satisfies Pick<LanguageModelProvider, 'searchPublicWeb'>)
      : {}),
    async generate(request, execution) {
      for await (const result of provider.stream!(request, execution)) {
        if (!result.ok) return result;
        if (result.value.type === 'completed') return providerSuccess(result.value.response);
      }
      return providerFailure({
        code: 'provider_unavailable',
        message: 'ChatGPT ended the stream before completing the response.',
        retryable: false,
      });
    },
    stream(request, execution) {
      // The lookup-answer limit ends only this request through its call signal.
      const linked = eitherAbortSignal(execution?.signal, execution?.callSignal);
      return cancellableStream(
        createChatGPTPlanStream(
          options,
          nextRequestID,
          request,
          continuationsByCallID,
          execution?.midTurnSteering,
          execution?.onResponseStarted,
          execution?.onProgress,
          execution?.onTransportDispatch,
        ),
        linked.signal,
        linked.release,
      );
    },
  };
  registerChatGPTPlanDirectPhoto(provider, options, nextRequestID);
  return provider;
}
