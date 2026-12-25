import type { ToolCall } from '@orot/model-runtime';
import type { ApiHttpStreamPacket } from '../../apiKey/apiKeyProviderTypes';
import { streamFrame } from '../../apiKey/testSupport/syntheticApiKeyStream';

type WireItem = Readonly<Record<string, unknown>>;

/** One finished function call exactly as a Responses output item carries it. */
export function responsesCallItem(call: ToolCall) {
  return {
    type: 'function_call',
    id: `item-${call.id}`,
    status: 'completed',
    call_id: call.id,
    name: call.name,
    arguments: JSON.stringify(call.arguments),
  };
}

/** The terminal copy of an item without its optional per-item status. */
export function withoutStatus({ status: _omitted, ...item }: WireItem) {
  return item;
}

export function responsesItemDone(item: WireItem, outputIndex = 0) {
  return {
    type: 'response.output_item.done',
    output_index: outputIndex,
    item,
  };
}

/** A complete synthetic turn: `finished` are the frames between creation and
 * the terminal, and `output` is what the terminal response repeats. */
export function responsesTurn(
  id: string,
  output: readonly WireItem[],
  finished: readonly WireItem[] = [],
): ApiHttpStreamPacket[] {
  return [
    { type: 'open' },
    streamFrame({ type: 'response.created', response: { id } }),
    ...finished.map(streamFrame),
    streamFrame({
      type: 'response.completed',
      response: { id, status: 'completed', output },
    }),
    { type: 'end' },
  ];
}

/** A turn that the service ended at its output limit after some text. */
export function responsesCutTurn(
  id: string,
  text: string,
): ApiHttpStreamPacket[] {
  return [
    { type: 'open' },
    streamFrame({ type: 'response.created', response: { id } }),
    streamFrame({ type: 'response.output_text.delta', delta: text }),
    streamFrame({
      type: 'response.incomplete',
      response: {
        id,
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
        output: [],
      },
    }),
    { type: 'end' },
  ];
}

/** A tool request whose terminal omits only the optional item status. */
export function responsesOmittedStatusTurn(id: string, call: ToolCall) {
  const item = responsesCallItem(call);
  return responsesTurn(id, [withoutStatus(item)], [responsesItemDone(item)]);
}
