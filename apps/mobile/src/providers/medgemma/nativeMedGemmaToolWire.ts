import type {
  JsonObject,
  JsonValue,
  LanguageModelRequest,
  LanguageModelResponse,
  ToolCall,
} from '@orot/model-runtime';
import { utf8ByteLength } from '../../aiFeatures/integration/evidenceUtils';
import {
  isJson,
  isRecord,
  jsonObject,
  nativeCall,
  nativeDeclarations,
  textParts,
  type TextPart,
} from './nativeMedGemmaToolFrames';

type CallReceipt = {
  readonly call: ToolCall;
  readonly batch: string;
  readonly count: number;
  readonly ordinal: number;
  consumed: boolean;
};

type ToolResponse = {
  readonly type: 'tool_response';
  readonly id: string;
  readonly name: string;
  readonly response: JsonValue;
};

const maxReceiptCount = 64;
const maxCallsPerTurn = 8;
const maxOutputTokens = 4096;
const maxReplyBytes = 32 * 1024;

/** The common workflow owns tool execution and permissions. This closure
 * only correlates verified native calls to their exact, single-use result. */
export function createNativeMedGemmaToolWire() {
  const receipts = new Map<string, CallReceipt>();

  function prepare(request: LanguageModelRequest) {
    const declarations = nativeDeclarations(request.tools);
    const requestedLimit = request.maxOutputTokens;
    const required = request.toolChoice === 'required';
    if (
      !declarations ||
      (required && !declarations.size) ||
      request.responseFormat ||
      request.temperature !== undefined ||
      (requestedLimit !== undefined &&
        (!Number.isSafeInteger(requestedLimit) ||
          requestedLimit < 1 ||
          requestedLimit > maxOutputTokens))
    )
      return;
    const messages: unknown[] = [];
    const system: TextPart[] = [];
    let tail: 'user' | 'assistant' | 'tool' | undefined;
    const seen = new Set<string>();
    const active = new Map<string, CallReceipt>();
    const fresh: CallReceipt[] = [];
    let results: ToolResponse[] | undefined;
    for (const message of request.messages) {
      // The graph appends trusted tool policy system messages after the user.
      // LiteRT has one system preface; preserve system order and every other role.
      if (message.role === 'system') {
        const parts = textParts(message.content);
        if (!parts || !parts.some(part => part.text.trim())) return;
        if (system.length) system.push({ type: 'text', text: '\n\n' });
        system.push(...parts);
        continue;
      }
      tail = message.role;
      if (message.role === 'tool') {
        const receipt = active.get(message.toolCallId);
        if (!results || !receipt || !isJson(message.result)) return;
        active.delete(message.toolCallId);
        if (!receipt.consumed) fresh.push(receipt);
        results.push({
          type: 'tool_response',
          id: message.toolCallId,
          name: receipt.call.name,
          response: message.result,
        });
        continue;
      }
      if (active.size || fresh.length) return;
      results = undefined;
      const content = textParts(message.content);
      const calls =
        message.role === 'assistant' ? message.toolCalls : undefined;
      if (
        !content ||
        (!content.some(part => part.text.trim()) && !calls?.length)
      )
        return;
      if (!calls?.length) {
        messages.push({ role: message.role, content });
        continue;
      }
      const frameCalls = [];
      const batch = receipts.get(calls[0]!.id)?.batch;
      for (const call of calls) {
        const receipt = receipts.get(call.id);
        if (
          !receipt ||
          receipt.batch !== batch ||
          receipt.count !== calls.length ||
          receipt.ordinal !== frameCalls.length ||
          seen.has(call.id) ||
          call.name !== receipt.call.name
        )
          return;
        seen.add(call.id);
        active.set(call.id, receipt);
        // The graph can normalize arguments when journaling. Do not replace
        // the original model frame or its ID with those rewritten arguments.
        frameCalls.push(nativeCall(receipt.call));
      }
      messages.push({
        role: 'assistant',
        ...(content.some(part => part.text.trim()) ? { content } : {}),
        tool_calls: frameCalls,
      });
      // LiteRT receives one tool-role frame with all responses in a batch.
      results = [];
      messages.push({ role: 'tool', content: results });
    }
    if (
      active.size ||
      (tail !== 'user' && tail !== 'tool') ||
      (tail === 'tool' && !fresh.length)
    )
      return;
    return {
      required,
      declarations,
      json: JSON.stringify({
        messages: system.length
          ? [{ role: 'system', content: system }, ...messages]
          : messages,
        ...(declarations.size ? { tools: [...declarations.values()] } : {}),
        ...(requestedLimit !== undefined
          ? { maxOutputTokens: requestedLimit }
          : {}),
        ...(required ? { requireTool: true } : {}),
      }),
      claim() {
        if (fresh.some(receipt => receipt.consumed)) return false;
        for (const receipt of fresh) receipt.consumed = true;
        return true;
      },
    };
  }

  function receive(
    raw: unknown,
    correlation: string,
    prepared: NonNullable<ReturnType<typeof prepare>>,
  ): LanguageModelResponse | 'required_tool_missing' | undefined {
    if (!isRecord(raw)) return;
    if (raw.status === 'required_tool_missing' && prepared.required)
      return 'required_tool_missing';
    if (
      typeof raw.text !== 'string' ||
      raw.text.length > maxReplyBytes ||
      utf8ByteLength(raw.text) > maxReplyBytes ||
      raw.text.includes('\0')
    )
      return;
    if (raw.status === 'complete') {
      if (prepared.required) return 'required_tool_missing';
      if (!raw.text.trim() || 'toolCalls' in raw) return;
      return { text: raw.text, toolCalls: [], finishReason: 'complete' };
    }
    if (raw.status !== 'tool_calls' || !Array.isArray(raw.toolCalls)) return;
    if (
      !raw.toolCalls.length ||
      raw.toolCalls.length > maxCallsPerTurn ||
      receipts.size + raw.toolCalls.length > maxReceiptCount
    )
      return;
    const calls: ToolCall[] = [];
    for (const rawCall of raw.toolCalls as unknown[]) {
      if (
        !isRecord(rawCall) ||
        typeof rawCall.name !== 'string' ||
        !prepared.declarations.has(rawCall.name) ||
        !jsonObject(rawCall.arguments)
      )
        return;
      calls.push({
        id: `${correlation}-${calls.length + 1}`,
        name: rawCall.name,
        arguments: JSON.parse(JSON.stringify(rawCall.arguments)) as JsonObject,
      });
    }
    if (utf8ByteLength(JSON.stringify(raw)) > maxReplyBytes) return;
    for (const [ordinal, call] of calls.entries())
      receipts.set(call.id, {
        batch: correlation,
        count: calls.length,
        ordinal,
        // The graph gets a separate argument object; it cannot mutate the receipt.
        call: {
          ...call,
          arguments: JSON.parse(JSON.stringify(call.arguments)) as JsonObject,
        },
        consumed: false,
      });
    return { text: raw.text, toolCalls: calls, finishReason: 'tool_calls' };
  }

  return { prepare, receive };
}
