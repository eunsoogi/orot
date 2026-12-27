import type { JsonObject, LanguageModelMessage } from '@orot/model-runtime';

/** A metadata-only receipt has no citable item. Once the model has consumed it,
 * the metadata alone keeps its meaning; an evidence or conflict receipt is whole. */
function settledResult(result: Extract<LanguageModelMessage, { role: 'tool' }>['result']) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
  const { evidenceIds, conflicts, readMetadata } = result as JsonObject;
  return readMetadata !== undefined &&
    Array.isArray(evidenceIds) &&
    !evidenceIds.length &&
    Array.isArray(conflicts) &&
    !conflicts.length
    ? readMetadata
    : result;
}

/** A continuation consumes only its last callback pair. Shorten settled
 * pairs on the outgoing copy, so a long but progressing read sequence stays in
 * the model's context. The pending callback and the graph's history are exact. */
export function compactSettledNativeReceipts(
  messages: readonly LanguageModelMessage[],
): readonly LanguageModelMessage[] {
  const pending = messages.at(-1);
  if (pending?.role !== 'tool') return messages;
  const occupied = new Set(
    messages.flatMap((message) =>
      message.role === 'assistant'
        ? (message.toolCalls ?? []).map((call) => call.id)
        : message.role === 'tool'
          ? [message.toolCallId]
          : [],
    ),
  );
  const aliases = new Map<string, string>();
  let serial = 0;
  for (const message of messages) {
    if (message.role !== 'tool' || message.toolCallId === pending.toolCallId) continue;
    let alias: string;
    do alias = `h${serial++}`;
    while (occupied.has(alias));
    aliases.set(message.toolCallId, alias);
  }
  if (!aliases.size) return messages;
  return messages.map((message) => {
    if (message.role === 'tool') {
      const alias = aliases.get(message.toolCallId);
      return alias
        ? { ...message, toolCallId: alias, result: settledResult(message.result) }
        : message;
    }
    if (message.role !== 'assistant' || !message.toolCalls?.length) return message;
    return {
      ...message,
      toolCalls: message.toolCalls.map((call) => ({
        ...call,
        id: aliases.get(call.id) ?? call.id,
      })),
    };
  });
}
