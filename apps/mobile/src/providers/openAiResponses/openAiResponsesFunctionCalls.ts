import type { LanguageModelRequest, ToolCall } from '@orot/model-runtime';
import { ApiConnectionError } from '../apiKey/apiKeyHttp';
import { isJsonObject, isRecord } from '../apiKey/wireJson';

const bad = () => new ApiConnectionError('malformed');
export const responsesTextLimit = 200_000;
export const responsesOutputLimit = 128;

type WireItem = Readonly<Record<string, unknown>>;

/** Items that one response stream marked as done. The caller records them only
 * between its created and terminal events, so they share that response's
 * lineage. They never add a call; they can only corroborate the terminal one. */
export function createFinishedResponsesItems() {
  const finished: Array<{ index: unknown; item: WireItem }> = [];
  return {
    record(event: WireItem) {
      // One entry past the limit is enough to know the evidence is unusable.
      if (isRecord(event.item) && finished.length <= responsesOutputLimit)
        finished.push({ index: event.output_index, item: event.item });
    },
    /** `status` is optional on a function call item. When the terminal copy omits
     * it, exactly one done item must state completion for the same position,
     * item, call, tool and byte-identical arguments. */
    proveCompleted(item: WireItem, index: number) {
      if (finished.length > responsesOutputLimit) return false;
      const related = finished.filter(
        entry => entry.index === index || entry.item.call_id === item.call_id,
      );
      const proof = related[0];
      return (
        related.length === 1 &&
        proof?.index === index &&
        proof.item.status === 'completed' &&
        ['type', 'id', 'call_id', 'name', 'namespace', 'arguments'].every(
          field => proof.item[field] === item[field],
        )
      );
    },
  };
}

/** Decodes a terminal function call only when it completed and was granted.
 * An explicit status, including null, is never replaced by other evidence. */
export function decodeResponsesFunctionCall(
  item: WireItem,
  request: LanguageModelRequest,
  proveCompleted: () => boolean,
): ToolCall {
  if (
    typeof item.call_id !== 'string' ||
    !item.call_id ||
    typeof item.name !== 'string' ||
    !request.tools?.some(tool => tool.name === item.name) ||
    typeof item.arguments !== 'string' ||
    item.arguments.length > responsesTextLimit ||
    !(Object.hasOwn(item, 'status')
      ? item.status === 'completed'
      : proveCompleted())
  )
    throw bad();
  let args: unknown;
  try {
    args = JSON.parse(item.arguments);
  } catch {
    throw bad();
  }
  if (!isJsonObject(args)) throw bad();
  return { id: item.call_id, name: item.name, arguments: args };
}
