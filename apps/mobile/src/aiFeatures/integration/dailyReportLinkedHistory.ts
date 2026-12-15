import type { LanguageModelRequest } from '@orot/model-runtime';

/** Daily's native continuation consumes only the last callback pair. Shorten
 * settled linked-history identifiers on the outgoing copy only, never the exact
 * pending callback, its producer/lease, or the application's full history. */
export function compactSettledDailyLinkIds(
  messages: LanguageModelRequest['messages'],
  linkedIds: ReadonlySet<string>,
): LanguageModelRequest['messages'] {
  const pending = messages.at(-1);
  if (pending?.role !== 'tool' || !linkedIds.size) return messages;
  const occupied = new Set<string>();
  for (const message of messages) {
    if (message.role === 'assistant')
      for (const call of message.toolCalls ?? []) occupied.add(call.id);
    if (message.role === 'tool') occupied.add(message.toolCallId);
  }
  const aliases = new Map<string, string>();
  let serial = 0;
  for (const message of messages) {
    if (
      message.role !== 'tool' ||
      message.toolCallId === pending.toolCallId ||
      !linkedIds.has(message.toolCallId) ||
      aliases.has(message.toolCallId)
    )
      continue;
    let alias: string;
    do alias = 'h' + serial++;
    while (occupied.has(alias));
    aliases.set(message.toolCallId, alias);
  }
  if (!aliases.size) return messages;
  return messages.map(message => {
    if (message.role === 'tool') {
      const alias = aliases.get(message.toolCallId);
      return alias ? { ...message, toolCallId: alias } : message;
    }
    if (message.role !== 'assistant' || !message.toolCalls?.length)
      return message;
    return {
      ...message,
      toolCalls: message.toolCalls.map(call => {
        const alias = aliases.get(call.id);
        return alias ? { ...call, id: alias } : call;
      }),
    };
  });
}
