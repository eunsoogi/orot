import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import type { ApiHttpStreamTransport } from '../apiKey/apiKeyProviderTypes';
import { streamApiKeyResponse } from '../apiKey/apiKeyStreamResponse';
import { ApiConnectionError } from '../apiKey/apiKeyHttp';
import { nativeApiHttpStreamTransport } from '../apiKey/nativeApiHttpStream';
import { classifyHttpStatus } from '../apiKey/wireJson';
import { OPENAI_RESPONSES_PROVIDER_ID } from './openAiResponsesIdentity';
import { isOpenAiResponsesHttpContextRefusal } from './openAiResponsesFailure';
import { openAiResponsesTextWire } from './openAiResponsesTextWire';

/** A separate provider instance from the menu image adapter. The standard
 * Conversation selection/dispatch must authorize the recipient before invoking
 * this provider; the account witness only proves ownership of the API key. */
export function createOpenAiResponsesConversationProvider(
  modelId: string,
  revision: number,
  streamTransport: ApiHttpStreamTransport = nativeApiHttpStreamTransport,
  catalogCurrent: () => boolean = () => true,
): LanguageModelProvider | undefined {
  const epoch = apiCredentialMutation.capture();
  if (!epoch) return;
  const accountCurrent = () =>
    epoch() && voiceSettingsStore.accountRevisionMatches(revision);
  const isCurrent = () => accountCurrent() && catalogCurrent();
  if (!isCurrent()) return;
  const displayName = 'OpenAI API (Responses)';
  const stream: NonNullable<LanguageModelProvider['stream']> = async function* (
    request,
    execution,
  ) {
    if (!isCurrent()) {
      const connected = accountCurrent();
      yield providerFailure({
        code: connected ? 'unsupported_capability' : 'credential_unavailable',
        retryable: false,
        message: connected
          ? 'The selected model is not available for Responses.'
          : 'OpenAI API is not connected.',
      });
      return;
    }
    const outer = execution?.signal;
    const abort = new AbortController();
    const stop = () => abort.abort();
    const unsubscribe = apiCredentialMutation.subscribe(stop);
    outer?.addEventListener('abort', stop, { once: true });
    const guarded: ApiHttpStreamTransport = async function* (
      outbound,
      signal,
      options,
    ) {
      // Optional higher-level authorization is rechecked immediately before
      // native start. Keep the fence until the transport acknowledges launch.
      const acquire = execution?.nativeHandoffFence;
      let fence = await acquire?.();
      try {
        if (signal?.aborted || !isCurrent() || (acquire && !fence?.current()))
          throw new ApiConnectionError('cancelled');
        // Forward observation to native start, not to fence acquisition or
        // the first packet. The inner adapter owns that dispatch boundary.
        for await (const packet of streamTransport(outbound, signal, options)) {
          fence?.dispose();
          fence = undefined;
          if (!isCurrent()) throw new ApiConnectionError('cancelled');
          yield packet;
        }
      } finally {
        fence?.dispose();
      }
    };
    try {
      if (outer?.aborted || !isCurrent()) stop();
      const run = streamApiKeyResponse(
        {
          descriptor: {
            displayName,
            wire: {
              classifyFailure: classifyHttpStatus,
              isContextRefusal: isOpenAiResponsesHttpContextRefusal,
            },
          },
          modelId,
          requestKey: async () => {
            const key = await voiceSettingsStore.responsesCredentials(
              revision,
              abort.signal,
            );
            return isCurrent() ? key : null;
          },
          streamTransport: guarded,
        },
        openAiResponsesTextWire,
      );
      for await (const event of run(request, {
        ...execution,
        signal: abort.signal,
      }))
        yield event;
    } finally {
      unsubscribe();
      outer?.removeEventListener('abort', stop);
    }
  };
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: OPENAI_RESPONSES_PROVIDER_ID,
    displayName,
    capabilities: {
      inputTypes: ['text'],
      streaming: true,
      structuredOutput: true,
      toolCalling: true,
      requestControls: ['maxOutputTokens'],
      providerDefaultReportOutput: true,
    },
    stream,
    async generate(request, execution) {
      for await (const event of stream(request, execution)) {
        if (!event.ok) return event;
        if (event.value.type === 'completed')
          return providerSuccess(event.value.response);
      }
      return providerFailure({
        code: 'malformed_response',
        retryable: false,
        message: 'OpenAI API did not finish the response.',
      });
    },
  };
  return provider;
}
