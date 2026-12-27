import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { conversationToolIds } from '../conversationTools/conversationToolDeclarations';

type Call = LanguageModelResponse['toolCalls'][number];
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Bind the next read result to the response just received. Runtime adds
 * citation aliases after a read. Keep the original page's citation list
 * on the wire so the native owner can still prove every row independently. */
export function pageToolExchange() {
  let first: LanguageModelRequest | undefined;
  let last:
    | { readonly request: LanguageModelRequest; wire: LanguageModelRequest }
    | undefined;
  let pending: Call | undefined;
  let consumed = 0;
  let previous: LanguageModelRequest['messages'] = [];
  /** Remembers what was sent. Only the runtime's one second request after a cut
   * reply may send it again, with the same content. */
  const sent = (request: LanguageModelRequest, wire: LanguageModelRequest) => {
    last = { request, wire };
    return wire;
  };
  return {
    received(response: LanguageModelResponse) {
      const call = response.toolCalls[0];
      pending =
        response.finishReason === 'tool_calls' &&
        response.toolCalls.length === 1 &&
        call?.name === conversationToolIds.recordingTranscript
          ? call
          : undefined;
    },
    project(request: LanguageModelRequest, repeated?: true) {
      if (repeated)
        return last && same(request, last.request) ? last.wire : undefined;
      if (!first) {
        if (
          request.messages.some(
            m => m.role === 'assistant' || m.role === 'tool',
          )
        )
          return;
        first = request;
        return sent(request, request);
      }
      if (
        !pending ||
        request.messages.length !== first.messages.length + consumed + 2
      )
        return;
      const base = request.messages.slice(0, first.messages.length);
      const history = request.messages.slice(first.messages.length, -2);
      const assistant = request.messages.at(-2),
        result = request.messages.at(-1);
      if (
        !same(previous, history) ||
        !same(request.tools, first.tools) ||
        !same(request.responseFormat, first.responseFormat) ||
        !base.every(
          (m, i) =>
            same(m, first!.messages[i]) ||
            (i === 2 &&
              m.role === 'user' &&
              typeof m.content === 'string' &&
              m.content.startsWith('Allowed citation references (')),
        ) ||
        assistant?.role !== 'assistant' ||
        assistant.content !== '' ||
        !same(assistant.toolCalls, [pending]) ||
        result?.role !== 'tool' ||
        result.toolCallId !== pending.id
      )
        return;
      const batch = result.result;
      if (
        !batch ||
        typeof batch !== 'object' ||
        Array.isArray(batch) ||
        !('items' in batch) ||
        !Array.isArray(batch.items)
      )
        return;
      const excerpts: string[] = [];
      for (const item of batch.items) {
        if (typeof item?.content !== 'string') return;
        excerpts.push(item.content);
      }
      consumed += 2;
      previous = request.messages.slice(first.messages.length);
      pending = undefined;
      return sent(request, {
        ...first,
        messages: [
          ...first.messages,
          assistant,
          { ...result, result: { excerpts } },
        ],
      });
    },
  };
}
