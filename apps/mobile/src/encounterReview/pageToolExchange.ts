import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { conversationToolIds } from '../conversationTools/conversationToolDeclarations';

type Call = LanguageModelResponse['toolCalls'][number];
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

function transcriptExcerpts(batch: object) {
  if (!('items' in batch) || !Array.isArray(batch.items)) return;
  const excerpts: string[] = [];
  for (const item of batch.items) {
    if (typeof item?.content !== 'string') return;
    excerpts.push(item.content);
  }
  return { excerpts };
}

/** A tool that ran nothing answers a closed code, never record content. The
 * first one of a page also names listed tools that can act. */
function declaredResult(
  value: object,
  listed: (name: unknown) => boolean,
): JsonObject | undefined {
  const { status, reason, usableTools, ...rest } = value as Record<
    string,
    unknown
  >;
  if (Object.keys(rest).length) return;
  if (
    usableTools !== undefined &&
    !(Array.isArray(usableTools) && usableTools.every(listed))
  )
    return;
  const named: JsonObject =
    usableTools === undefined ? {} : { usableTools: usableTools as string[] };
  if (status === 'outside_consent' && reason === undefined)
    return { status, ...named };
  return status === 'nothing_to_act_on' && typeof reason === 'string'
    ? { status, reason, ...named }
    : undefined;
}

/** Bind the next tool result to the response just received. Runtime adds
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
        call &&
        first?.tools?.some(({ name }) => name === call.name)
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
      // The final step lists no tool and says so in its last instruction.
      const closing = !request.tools?.length;
      const policy = base.length - 1;
      const assistant = request.messages.at(-2),
        result = request.messages.at(-1);
      if (
        !same(previous, history) ||
        !(closing || same(request.tools, first.tools)) ||
        !same(request.responseFormat, first.responseFormat) ||
        !base.every(
          (m, i) =>
            same(m, first!.messages[i]) ||
            (closing && i === policy && m.role === 'system') ||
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
      if (!batch || typeof batch !== 'object' || Array.isArray(batch)) return;
      const projected =
        pending.name === conversationToolIds.recordingTranscript
          ? transcriptExcerpts(batch)
          : declaredResult(batch, name =>
              first!.tools!.some(tool => tool.name === name),
            );
      if (!projected) return;
      consumed += 2;
      previous = request.messages.slice(first.messages.length);
      pending = undefined;
      const { tools, ...page } = first;
      return sent(request, {
        ...page,
        ...(!closing && { tools }),
        messages: [
          ...(closing
            ? [...first.messages.slice(0, policy), base[policy]!]
            : first.messages),
          assistant,
          { ...result, result: projected },
        ],
      });
    },
  };
}
