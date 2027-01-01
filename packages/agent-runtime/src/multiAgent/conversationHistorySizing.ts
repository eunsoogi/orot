import type { JsonValue, LanguageModelRequest } from '@orot/model-runtime';
import { canonicalJson } from './protocol';

/** The caller's protected conversation history owner, never an adapter or a
 * provider branch. The minimum contains only the original verbatim tail. */
export type ConversationHistorySizingOwner = {
  /** App-owned proof of the non-history payload in an unsplit envelope. */
  historyEnvelope?(content: string): string | undefined;
  currentContext(): JsonValue | undefined;
  /** Whether the current history stays in the share the adapter declared for it.
   * Undefined without a declaration, or when no summary could bring it back. */
  withinTurnRoom?(): Promise<boolean | undefined>;
  /** False when no earlier turn may give way, so a measured request stays whole. */
  compactible?(): boolean;
  minimum(): Promise<JsonValue | undefined>;
  prepare(
    room: number,
    fits: (candidate: JsonValue) => Promise<boolean>,
    allowOmitted?: true,
  ): Promise<
    | {
        readonly context: JsonValue;
        accept(): Promise<void>;
      }
    | undefined
  >;
};

export type ActiveConversationTask = {
  originalBase: LanguageModelRequest;
  historyEnvelope?: ConversationHistorySizingOwner['historyEnvelope'];
  base: LanguageModelRequest;
  historySettled?: true;
  build(context: JsonValue): Promise<LanguageModelRequest | undefined>;
  accept(context: JsonValue, base: LanguageModelRequest): void;
};

type HistoryEnvelope = ConversationHistorySizingOwner['historyEnvelope'];

function historySpan(request: LanguageModelRequest, envelope?: HistoryEnvelope) {
  const prefix = request.conversationPrefix;
  if (!prefix?.hasHistory) {
    if (!envelope) return;
    const matches = request.messages.flatMap((message, start) => {
      const remainder =
        message.role === 'user' && typeof message.content === 'string'
          ? envelope(message.content)
          : undefined;
      return remainder === undefined ? [] : [{ start, count: 1, messages: [message], remainder }];
    });
    return matches.length === 1 ? matches[0] : undefined;
  }
  const start = request.messages.findIndex((message) => message.role !== 'system');
  const count = prefix.historyBlocks ?? 1;
  if (start < 0 || !Number.isSafeInteger(count) || count < 1) return undefined;
  const messages = request.messages.slice(start, start + count);
  if (messages.length !== count || messages.some((message) => message.role !== 'user'))
    return undefined;
  return { start, count, messages, remainder: undefined };
}

function withoutHistory(
  request: LanguageModelRequest,
  span: NonNullable<ReturnType<typeof historySpan>>,
) {
  const remainder = {
    ...request,
    messages: [
      ...request.messages.slice(0, span.start),
      ...request.messages.slice(span.start + span.count),
    ],
  };
  Reflect.deleteProperty(remainder, 'conversationPrefix');
  return canonicalJson(remainder);
}

/** Replace only the exact history region in an already offered and steering-
 * bound request. A candidate comes from the shipping task builder; any change
 * outside the history region belongs to that other task, not to sizing. */
export function reframeConversationHistory(
  base: LanguageModelRequest,
  actual: LanguageModelRequest,
  candidate: LanguageModelRequest,
  envelope?: HistoryEnvelope,
): LanguageModelRequest | undefined {
  const original = historySpan(base, envelope);
  const current = historySpan(actual, envelope);
  const compacted = historySpan(candidate, envelope);
  if (
    !original ||
    !current ||
    !compacted ||
    original.remainder !== compacted.remainder ||
    original.remainder !== current.remainder ||
    canonicalJson(original.messages) !== canonicalJson(current.messages) ||
    withoutHistory(base, original) !== withoutHistory(candidate, compacted)
  )
    return undefined;
  const framed = {
    ...actual,
    messages: [
      ...actual.messages.slice(0, current.start),
      ...compacted.messages,
      ...actual.messages.slice(current.start + current.count),
    ],
  };
  // The canonical journal distinguishes an absent field from explicit undefined.
  if (Object.prototype.hasOwnProperty.call(candidate, 'conversationPrefix'))
    framed.conversationPrefix = candidate.conversationPrefix;
  else Reflect.deleteProperty(framed, 'conversationPrefix');
  return framed;
}

/** A repeated response may still hold the original node argument. Use only
 * the node's own accepted exact history projection, never a journal payload. */
export function currentConversationRequest(
  task: ActiveConversationTask | undefined,
  request: LanguageModelRequest,
): LanguageModelRequest {
  if (!task || task.originalBase === task.base) return request;
  return (
    reframeConversationHistory(task.originalBase, request, task.base, task.historyEnvelope) ??
    request
  );
}
