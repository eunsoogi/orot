import {
  bindImageInputPort,
  captureDirectPhotoGroup,
  type ImageInputPort,
  type ImageInputRequest,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { CompletedContinuationCache } from './completed-continuation';
import { cancellableStream } from './cancellable-stream';
import type { ChatGPTPlanProviderOptions } from './provider';
import { isServiceReply } from './errors';
import { createChatGPTPlanStream } from './stream';

/** The legacy single-photo API and the normalized group share the same wire. */
export type ApprovedPhoto = Omit<ImageInputRequest, 'jpegBase64s'> &
  Readonly<{
    jpegBase64?: string;
    jpegBase64s?: readonly string[];
  }>;

export type DirectPhotoSender = (input: ApprovedPhoto) => Promise<string | null>;

const senders = new WeakMap<
  LanguageModelProvider,
  Readonly<{ model: string; send: DirectPhotoSender; port: ImageInputPort }>
>();
/** An ordinary language-model provider (or shallow copy) has no image dispatch port. */
export function chatGPTPlanDirectPhoto(provider: LanguageModelProvider) {
  return senders.get(provider);
}

export function registerChatGPTPlanDirectPhoto(
  provider: LanguageModelProvider,
  options: ChatGPTPlanProviderOptions,
  nextRequestID: () => string,
) {
  const bridge = options.bridge;
  const startPhotoResponse = bridge.startPhotoResponse;
  if (options.model.supportsDirectPhoto !== true) return;
  if (!startPhotoResponse) {
    // The model can see photos but this app bridge has no photo transport: report the
    // route as unavailable, never as a model limitation, and send nothing.
    bindImageInputPort(provider, {
      model: options.model.slug,
      destination: 'remote',
      support: async () => 'unavailable',
      send: async () => null,
    });
    return;
  }
  const account = options.issuedClientID;
  const model = options.model.slug;
  // Reuse cancellation and stream validation, not the generic text/tools transport.
  // The real bridge receives only one photo envelope, never a placeholder prompt.
  const send: DirectPhotoSender = async ({
    text,
    jpegBase64,
    jpegBase64s,
    signal,
    isCurrent,
    beforeNativeStart,
    onFailure,
  }) => {
    const photos = captureDirectPhotoGroup(jpegBase64s ?? [jpegBase64]);
    if (
      signal.aborted ||
      !isCurrent() ||
      text.length > 4000 ||
      !photos ||
      (jpegBase64s && jpegBase64 !== undefined)
    )
      return null;
    const current = () => !signal.aborted && isCurrent();
    const photo = Object.freeze(
      photos.length === 1 ? { text, jpegBase64: photos[0]! } : { text, jpegBase64s: photos },
    );
    let requestID: string | undefined;
    let replied = false;
    const transport = {
      startResponse(id: string) {
        requestID = id;
        if (!current() || beforeNativeStart?.() === false || !current())
          return Promise.reject(new Error('Photo owner changed.'));
        return startPhotoResponse.call(bridge, id, account, {
          model,
          directPhoto: photo,
        });
      },
      listModels: bridge.listModels.bind(bridge),
      subscribe: (listener: Parameters<typeof bridge.subscribe>[0]) =>
        bridge.subscribe((event) => {
          if (event.type === 'failed' && event.requestId === requestID)
            replied = isServiceReply(event.error);
          listener(event);
        }),
      cancelResponse: bridge.cancelResponse.bind(bridge),
    };
    const stream = cancellableStream(
      createChatGPTPlanStream(
        { ...options, bridge: transport },
        nextRequestID,
        { messages: [{ role: 'user', content: '' }] },
        new CompletedContinuationCache(),
      ),
      signal,
    );
    for await (const result of stream) {
      if (!result.ok && current())
        onFailure?.(
          replied || result.error.code === 'malformed_response'
            ? { ...result.error, answered: true }
            : result.error,
        );
      if (!current() || !result.ok || result.value.type === 'tool_call') return null;
      if (result.value.type === 'completed') {
        const response = result.value.response;
        const answer =
          response.finishReason === 'complete' && !response.toolCalls.length
            ? response.text.trim()
            : '';
        if (!answer)
          onFailure?.({
            code: 'malformed_response',
            message: 'ChatGPT answered the photo without text.',
            retryable: false,
            answered: true,
          });
        return answer || null;
      }
    }
    return null;
  };
  const port = bindImageInputPort(provider, { model, destination: 'remote', send });
  senders.set(provider, Object.freeze({ model, send, port }));
}
