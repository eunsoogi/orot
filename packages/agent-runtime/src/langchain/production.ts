import type {
  LanguageModelProvider,
  LanguageModelRequest,
  LanguageModelResponse,
  LanguageModelStreamEvent,
} from '@orot/model-runtime';
import { restoreApprovedPlainTextIdentity } from '@orot/model-runtime';
import { NativeStreamingChatModel } from './streaming';
import { NativeChatModelError } from './chatModel';
import { toLangChainMessages } from './messages';
import { watchLookupAnswerStream } from './lookupAnswerWatchdog';

/** Every production provider uses its terminal response for final text. Live text is preview-only. */
export function createProductionChatModel(provider: LanguageModelProvider) {
  return new NativeStreamingChatModel(provider, 'buffered');
}

/** Keep native-only response data while dispatching once through the standard private adapter.
 * The caller owns consent and budgets. This observer neither retries nor executes tools. */
export async function invokeProductionRequest(
  provider: LanguageModelProvider,
  request: LanguageModelRequest,
  signal?: AbortSignal,
  streaming = false,
  onText?: (text: string) => void,
  onStopRequest?: () => void,
  onOwnedNativeText?: (
    event: Extract<LanguageModelStreamEvent, { type: 'text_delta' | 'text_snapshot' }>,
  ) => void,
  analysisContextWindow?: number,
  watchLookupAnswer?: true,
  onStreamTextObserved?: () => void,
): Promise<LanguageModelResponse> {
  let response: LanguageModelResponse | undefined;
  const observed: LanguageModelProvider = {
    ...provider,
    generate: async (wire, options) => {
      wire = restoreEmptyCollections(request, wire);
      assertSameRequest(request, wire);
      wire = restoreApprovedPlainTextIdentity(request, wire);
      const result = await provider.generate(wire, {
        ...options,
        ...(analysisContextWindow === undefined ? {} : { analysisContextWindow }),
      });
      if (result.ok) response = result.value;
      return result;
    },
    ...(provider.stream
      ? {
          async *stream(wire, options) {
            wire = restoreEmptyCollections(request, wire);
            assertSameRequest(request, wire);
            wire = restoreApprovedPlainTextIdentity(request, wire);
            const execution = {
              ...options,
              // Only this buffered path accepts unvalidated JSON fragments.
              ...(wire.responseFormat ? { privateStructuredDeltas: true as const } : {}),
              ...(watchLookupAnswer ? { watchLookupAnswer } : {}),
              ...(analysisContextWindow === undefined ? {} : { analysisContextWindow }),
            };
            // The adapter declares its limits. The call gets its own stop signal so a
            // stalled request is cancelled while the run signal stays live.
            const limits = watchLookupAnswer
              ? provider.capabilities.lookupAnswerWatchdog
              : undefined;
            const iterator = (
              limits
                ? watchLookupAnswerStream(
                    (callSignal, onProgress) =>
                      provider.stream!(wire, { ...execution, callSignal, onProgress }),
                    limits,
                    options?.signal ?? signal,
                  )
                : provider.stream!(wire, execution)
            )[Symbol.asyncIterator]();
            const stop = () => {
              try {
                if (iterator.return) {
                  Promise.resolve(iterator.return()).catch(() => undefined);
                  onStopRequest?.();
                }
              } catch {
                /* An unsuccessful stop request is not proof of native cancellation. */
              }
            };
            signal?.addEventListener('abort', stop, { once: true });
            try {
              for await (const result of { [Symbol.asyncIterator]: () => iterator }) {
                if (result.ok) {
                  const event = result.value;
                  if (event.type === 'completed') response = event.response;
                  // Observe only the presence of actual text before terminal failure.
                  // Structured deltas stay private, and no text leaves this callback.
                  if (
                    !signal?.aborted &&
                    (event.type === 'text_delta' || event.type === 'text_snapshot') &&
                    event.text.length > 0
                  ) {
                    try {
                      onStreamTextObserved?.();
                    } catch {
                      /* Failure observation cannot change provider behavior. */
                    }
                  }
                  // Keep general LangChain previews buffered. Only a closed, ephemeral
                  // projection is allowed to observe owned native text before completion.
                  if (
                    !signal?.aborted &&
                    !wire.responseFormat &&
                    (event.type === 'text_delta' || event.type === 'text_snapshot')
                  ) {
                    try {
                      onOwnedNativeText?.(event);
                    } catch {
                      /* Optional layout projection cannot affect the workflow. */
                    }
                  }
                }
                yield result;
              }
            } finally {
              signal?.removeEventListener('abort', stop);
            }
          },
        }
      : {}),
  };
  const model = createProductionChatModel(observed);
  const bound = request.tools?.length
    ? model.bindTools(
        request.tools.map((tool) => ({
          type: 'function',
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema,
          },
        })),
        { tool_choice: request.toolChoice ?? 'auto' },
      )
    : model;
  const input = toLangChainMessages(request.messages);
  const options = {
    signal,
    ...(request.responseFormat ? { responseFormat: request.responseFormat } : {}),
    ...(request.maxOutputTokens === undefined ? {} : { maxOutputTokens: request.maxOutputTokens }),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
  };
  if (streaming) {
    for await (const part of await bound.stream(input, options)) {
      if (typeof part.content === 'string' && part.content) onText?.(part.content);
    }
  } else await bound.invoke(input, options);
  if (!response)
    throw new NativeChatModelError({ code: 'internal_error', message: '', retryable: false });
  return response;
}

/** LangChain omits empty optional tool arrays. Restore only explicitly approved empty fields,
 * then compare the complete reconstructed payload before passing it to the native provider. */
function restoreEmptyCollections(
  approved: LanguageModelRequest,
  wire: LanguageModelRequest,
): LanguageModelRequest {
  return {
    ...wire,
    // This boundary belongs to the approved app request, never the model or a message string.
    ...(approved.conversationPrefix ? { conversationPrefix: approved.conversationPrefix } : {}),
    ...(approved.tools?.length === 0 && wire.tools === undefined ? { tools: [] } : {}),
    messages: wire.messages.map((message, index) => {
      const original = approved.messages[index];
      return message.role === 'assistant' &&
        original?.role === 'assistant' &&
        original.toolCalls?.length === 0 &&
        message.toolCalls === undefined
        ? { ...message, toolCalls: [] }
        : message;
    }),
  };
}

/** Reconstructed adapter requests must match the exact payload approved by the caller. */
function assertSameRequest(approved: LanguageModelRequest, wire: LanguageModelRequest) {
  const fields = [
    'messages',
    'tools',
    'toolChoice',
    'conversationPrefix',
    'responseFormat',
    'maxOutputTokens',
    'temperature',
  ] as const;
  if (fields.some((field) => canonical(approved[field]) !== canonical(wire[field])))
    throw new NativeChatModelError({ code: 'invalid_request', message: '', retryable: false });
}

/** Message conversion may reorder JSON object keys without changing the approved data. */
function canonical(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const record = value as Record<string, unknown>;
  return (
    '{' +
    Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => JSON.stringify(key) + ':' + canonical(record[key]))
      .join(',') +
    '}'
  );
}
