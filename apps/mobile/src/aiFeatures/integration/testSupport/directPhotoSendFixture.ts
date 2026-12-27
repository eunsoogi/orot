import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
  type ChatGPTPlanNativeEvent,
} from '@orot/provider-openai';
import { t } from '../../../i18n';
import type { SelectedAiResolution } from '../provider';
import { type ConversationPhotoImageDecision } from '../sendConversationPhotoImage';

export const syntheticDirectJPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAIABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAcI/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABQBAQAAAAAAAAAAAAAAAAAAAAD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCMtmAD/9k=';

export function setupPhotoSend(
  options: {
    modelId?: string;
    supportsPhoto?: boolean;
    hasTransport?: boolean;
    approve?: boolean;
    holdNative?: boolean;
    safetyRefusal?: boolean;
    /** The native failure event of the photo request. */
    failure?: Extract<ChatGPTPlanNativeEvent, { type: 'failed' }>['error'];
    onSubscribe?: () => void;
    reply?: (images: readonly string[]) => string;
    textReply?: string;
  } = {},
) {
  const modelId = options.modelId ?? 'synthetic-declared-model';
  const controller = new AbortController();
  let listener: ((event: ChatGPTPlanNativeEvent) => void) | undefined;
  let invalidate: (() => void) | undefined;
  let current = true;
  type Start = NonNullable<ChatGPTPlanNativeBridge['startPhotoResponse']>;
  const startPhotoResponse = jest.fn<ReturnType<Start>, Parameters<Start>>(
    async (id, _account, { directPhoto }) => {
      if (options.holdNative) return;
      const error = options.safetyRefusal
        ? { code: 'safety_refusal' }
        : options.failure;
      if (error) {
        listener?.({ requestId: id, type: 'failed', error });
        return;
      }
      const images =
        'jpegBase64' in directPhoto
          ? [directPhoto.jpegBase64]
          : directPhoto.jpegBase64s;
      const text = options.reply?.(images) ?? '합성 사진 설명';
      listener?.({
        requestId: id,
        type: 'response_started',
        responseId: 'synthetic',
      });
      listener?.({ requestId: id, type: 'text_delta', text });
      listener?.({ requestId: id, type: 'completed', text });
    },
  );
  type TextStart = ChatGPTPlanNativeBridge['startResponse'];
  const ordinaryStart = jest.fn<ReturnType<TextStart>, Parameters<TextStart>>(
    async id => {
      const text = options.textReply;
      if (text === undefined) return;
      listener?.({
        requestId: id,
        type: 'response_started',
        responseId: 'synthetic-text',
      });
      listener?.({ requestId: id, type: 'text_delta', text });
      listener?.({ requestId: id, type: 'completed', text });
    },
  );
  const cancelResponse = jest.fn();
  const bridge: ChatGPTPlanNativeBridge = {
    startResponse: ordinaryStart,
    ...(options.hasTransport !== false ? { startPhotoResponse } : {}),
    cancelResponse,
    listModels: async () => [],
    subscribe(handler) {
      listener = handler;
      options.onSubscribe?.();
      return () => {
        listener = undefined;
      };
    },
  };
  const provider = createChatGPTPlanProvider({
    bridge,
    issuedClientID: 'synthetic-owner',
    model: {
      slug: modelId,
      displayName: 'Synthetic model',
      supportsDirectPhoto: options.supportsPhoto !== false,
    },
    requestIDFactory: () => 'one-synthetic-request',
  });
  const selected: Extract<SelectedAiResolution, { status: 'ready' }> = {
    status: 'ready',
    provider,
    modelId,
    recipient: t('nextVisit.recipient.chatgpt'),
    remoteProcessing: true,
    option: {
      provider,
      modelId,
      displayName: 'Synthetic model',
      privacyBoundary: 'selected-context-remote',
      availability: { status: 'available' },
    },
    selection: { providerId: provider.id, modelId },
  };
  const confirm = jest.fn<
    Promise<boolean>,
    [ConversationPhotoImageDecision, AbortSignal]
  >(async () => options.approve ?? true);
  const input = {
    selected,
    jpegBase64: syntheticDirectJPEG,
    prompt: '',
    signal: controller.signal,
    isCurrent: () => current,
    subscribeInvalidation(callback: () => void) {
      invalidate = callback;
      return () => {
        invalidate = undefined;
      };
    },
    confirm,
  };
  return {
    input,
    controller,
    startPhotoResponse,
    ordinaryStart,
    cancelResponse,
    retire() {
      current = false;
      invalidate?.();
    },
  };
}
