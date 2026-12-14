import { AIMessage, ToolMessage } from '@langchain/core/messages';
import type { LanguageModelMessage } from '@orot/model-runtime';
import { toLangChainMessages } from '../langchain/messages';
import type { NativeToolMessages } from './nativeTools';

/** Append only one serializable tool result for the graph's outstanding assistant call. */
export function stageNativeToolResultMessage(
  messages: NativeToolMessages | undefined,
  callId: string | undefined,
  result: Extract<LanguageModelMessage, { role: 'tool' }>['result'],
): (() => boolean) | undefined {
  if (!callId || !messages) return;
  const canAppend = () => {
    const matchingCalls = messages.reduce(
      (count, message) =>
        count +
        (AIMessage.isInstance(message)
          ? (message.tool_calls?.filter((call) => call.id === callId).length ?? 0)
          : 0),
      0,
    );
    return (
      matchingCalls === 1 &&
      !messages.some(
        (message) => ToolMessage.isInstance(message) && message.tool_call_id === callId,
      )
    );
  };
  if (!canAppend()) return;
  try {
    const [toolMessage] = toLangChainMessages([{ role: 'tool', toolCallId: callId, result }]);
    if (!toolMessage || !ToolMessage.isInstance(toolMessage)) return;
    return () => {
      if (!canAppend()) return false;
      messages.push(toolMessage);
      return true;
    };
  } catch {
    return;
  }
}

export function appendNativeToolResultMessage(
  messages: NativeToolMessages | undefined,
  callId: string | undefined,
  result: Extract<LanguageModelMessage, { role: 'tool' }>['result'],
): boolean {
  return stageNativeToolResultMessage(messages, callId, result)?.() === true;
}
