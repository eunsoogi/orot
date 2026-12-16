import type { LanguageModelMessage } from '@orot/model-runtime';
import { AIMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { toLangChainMessages, toNativeMessages } from '../langchain/messages';
/** Keep standard messages between graph nodes; checkpoints retain neither tool payloads nor evidence text. */
export type NativeToolMessages = BaseMessage[];
/** Convert only when crossing back into the provider-neutral request contract. */
export function nativeToolMessagesForRequest(
  messages: NativeToolMessages | undefined,
): readonly LanguageModelMessage[] {
  return toNativeMessages(messages ?? []).messages;
}
/** Append only one serializable tool result for the graph's outstanding assistant call. */
export function appendNativeToolResultMessage(
  messages: NativeToolMessages | undefined,
  callId: string | undefined,
  result: Extract<LanguageModelMessage, { role: 'tool' }>['result'],
): boolean {
  if (!callId || !messages) return false;
  const matchingCalls = messages.reduce(
    (count, message) =>
      count +
      (AIMessage.isInstance(message)
        ? (message.tool_calls?.filter((call) => call.id === callId).length ?? 0)
        : 0),
    0,
  );
  if (
    matchingCalls !== 1 ||
    messages.some((message) => ToolMessage.isInstance(message) && message.tool_call_id === callId)
  )
    return false;
  try {
    const [toolMessage] = toLangChainMessages([{ role: 'tool', toolCallId: callId, result }]);
    if (!toolMessage || !ToolMessage.isInstance(toolMessage)) return false;
    messages.push(toolMessage);
    return true;
  } catch {
    return false;
  }
}
export function hasToolCallIdentity(message: BaseMessage, callId: string): boolean {
  if (AIMessage.isInstance(message))
    return message.tool_calls?.some((call) => call.id === callId) ?? false;
  return ToolMessage.isInstance(message) && message.tool_call_id === callId;
}
