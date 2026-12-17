import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  AIMessage,
  HumanMessage,
  type BaseMessage,
  type BaseMessageLike,
} from '@langchain/core/messages';
import type { ChatResult, LLMResult } from '@langchain/core/outputs';
import type { ImageInputPort, ImageInputRequest, ProviderError } from '@orot/model-runtime';
import {
  NativeChatModelError,
  type NativeChatModelCallOptions,
} from '../langchain/chatModelSupport';

const JPEG = 'image/jpeg';

/** Standard LangChain multimodal content: one instruction and inline JPEG blocks. */
export function imageAnalysisMessage(text: string, jpegBase64s: readonly string[]): HumanMessage {
  return new HumanMessage({
    content: [
      { type: 'text', text },
      ...jpegBase64s.map((data) => ({ type: 'image' as const, mimeType: JPEG, data })),
    ],
  });
}

/** Host-owned callbacks never enter a message, graph state or model payload. */
export type ImageInputFence = Pick<
  ImageInputRequest,
  'isCurrent' | 'beforeNativeStart' | 'onFailure' | 'responseFormat'
>;

function invalid(): never {
  throw new NativeChatModelError({
    code: 'invalid_request',
    message: 'Unsupported image analysis message.',
    retryable: false,
  });
}

/** Accept exactly one human message of text plus base64 JPEG image blocks. */
function readImageRequest(messages: readonly BaseMessage[]) {
  const [message] = messages;
  if (messages.length !== 1 || !HumanMessage.isInstance(message)) return invalid();
  const content = message.content;
  if (!Array.isArray(content)) return invalid();
  let text = '';
  const jpegBase64s: string[] = [];
  for (const block of content as readonly Record<string, unknown>[]) {
    if (block?.type === 'text' && typeof block.text === 'string') text += block.text;
    else if (
      block?.type === 'image' &&
      block.mimeType === JPEG &&
      typeof block.data === 'string' &&
      block.url === undefined &&
      block.fileId === undefined
    )
      jpegBase64s.push(block.data);
    else return invalid();
  }
  if (!jpegBase64s.length) return invalid();
  return { text, jpegBase64s };
}

/**
 * The thin LangChain model over one provider adapter's image port. It is the only
 * place a feature's standard multimodal message becomes an adapter image request, so
 * every adapter (ChatGPT Plan, API keys, Apple on-device, Apple Private Cloud Compute)
 * is driven by the same message shape. It has no fallback: a failed or unavailable
 * port never retries with another provider or destination.
 *
 * Raw messages carry photo bytes, so `generate` bypasses LangChain callbacks and
 * tracers, and the model disables cache and retries so nothing is stored or resent.
 */
export class ImageInputChatModel extends BaseChatModel<NativeChatModelCallOptions> {
  constructor(
    private readonly port: ImageInputPort,
    private readonly fence: ImageInputFence,
  ) {
    super({ cache: false, maxRetries: 0, disableStreaming: true });
  }

  _llmType() {
    return 'orot-image-input';
  }

  /** Keep photo bytes out of callbacks; invoke reaches here through generatePrompt. */
  async generate(
    messages: BaseMessageLike[][],
    options?: string[] | Partial<NativeChatModelCallOptions>,
  ): Promise<LLMResult> {
    if (Array.isArray(options) || messages.length !== 1) return invalid();
    const converted = ImageInputChatModel._convertInputToPromptValue(messages[0]!).toChatMessages();
    const result = await this._generate(converted, (options ?? {}) as this['ParsedCallOptions']);
    return { generations: [result.generations] };
  }

  async _generate(
    messages: BaseMessage[],
    options: this['ParsedCallOptions'],
  ): Promise<ChatResult> {
    const request = readImageRequest(messages);
    const signal = options.signal ?? new AbortController().signal;
    const cancelled = () =>
      Object.assign(new Error('Image analysis cancelled.'), { name: 'AbortError' });
    if (signal.aborted || !this.fence.isCurrent()) throw cancelled();
    if (this.fence.responseFormat && !this.port.structuredOutput) {
      throw new NativeChatModelError({
        code: 'unsupported_capability',
        message: 'Structured photo output is unavailable.',
        retryable: false,
      });
    }
    let failure: ProviderError | undefined;
    const text = await this.port.send({
      ...request,
      ...(this.fence.responseFormat ? { responseFormat: this.fence.responseFormat } : {}),
      signal,
      isCurrent: this.fence.isCurrent,
      beforeNativeStart: this.fence.beforeNativeStart,
      onFailure: (error) => {
        failure = error;
        try {
          this.fence.onFailure?.(error);
        } catch {
          /* Observation cannot change the result. */
        }
      },
    });
    if (signal.aborted || !this.fence.isCurrent()) throw cancelled();
    if (!text)
      throw new NativeChatModelError(
        failure ?? { code: 'provider_unavailable', message: '', retryable: false },
      );
    return {
      generations: [
        {
          text,
          message: new AIMessage({
            content: text,
            response_metadata: { finish_reason: 'complete' },
          }),
        },
      ],
    };
  }
}
