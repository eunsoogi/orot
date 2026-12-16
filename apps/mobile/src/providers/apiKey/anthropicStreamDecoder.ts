import type {
  ApiKeyStreamDecoder,
  ApiKeyWireFormat,
} from './apiKeyProviderTypes';
import { ApiConnectionError } from './apiKeyHttp';
import { parseStreamJson } from './apiKeySse';
import { isRecord } from './wireJson';

type Block = {
  readonly content: Record<string, unknown>;
  text: string;
  partialInput: string;
  stopped: boolean;
};

function invalid(): never {
  throw new ApiConnectionError('malformed');
}

/** Anthropic sends cumulative usage and tool JSON fragments in separate events.
 * Reconstruct the ordinary Messages envelope so stop reasons and tool validation
 * follow the exact same rules as a non-streaming turn. */
export function createAnthropicStreamDecoder(
  parse: ApiKeyWireFormat['parseGenerate'],
): ApiKeyStreamDecoder {
  const blocks = new Map<number, Block>();
  let started = false;
  let stopped = false;
  let stopReason: unknown;
  let usage: Record<string, unknown> = {};
  return {
    push(event) {
      if (!isRecord(event)) return invalid();
      switch (event.type) {
        case 'message_start':
          if (
            started ||
            !isRecord(event.message) ||
            event.message.type !== 'message'
          )
            return invalid();
          started = true;
          if (isRecord(event.message.usage)) usage = event.message.usage;
          return [];
        case 'content_block_start': {
          if (
            !started ||
            stopped ||
            typeof event.index !== 'number' ||
            blocks.has(event.index) ||
            !isRecord(event.content_block)
          )
            return invalid();
          const content = event.content_block;
          const text =
            content.type === 'text' && typeof content.text === 'string'
              ? content.text
              : '';
          blocks.set(event.index, {
            content,
            text,
            partialInput: '',
            stopped: false,
          });
          return text ? [text] : [];
        }
        case 'content_block_delta': {
          const block =
            typeof event.index === 'number'
              ? blocks.get(event.index)
              : undefined;
          if (!block || block.stopped || !isRecord(event.delta))
            return invalid();
          if (
            block.content.type === 'text' &&
            event.delta.type === 'text_delta'
          ) {
            if (typeof event.delta.text !== 'string') return invalid();
            block.text += event.delta.text;
            return [event.delta.text];
          }
          if (
            block.content.type === 'tool_use' &&
            event.delta.type === 'input_json_delta'
          ) {
            if (typeof event.delta.partial_json !== 'string') return invalid();
            block.partialInput += event.delta.partial_json;
          }
          return [];
        }
        case 'content_block_stop': {
          const block =
            typeof event.index === 'number'
              ? blocks.get(event.index)
              : undefined;
          if (!block || block.stopped) return invalid();
          block.stopped = true;
          return [];
        }
        case 'message_delta':
          if (!started || stopped || !isRecord(event.delta)) return invalid();
          if (typeof event.delta.stop_reason === 'string')
            stopReason = event.delta.stop_reason;
          if (isRecord(event.usage)) usage = { ...usage, ...event.usage };
          return [];
        case 'message_stop':
          if (
            !started ||
            stopped ||
            Array.from(blocks.values()).some(block => !block.stopped)
          )
            return invalid();
          stopped = true;
          return [];
        default:
          return [];
      }
    },
    progress(event) {
      if (!isRecord(event)) return undefined;
      if (
        event.type === 'content_block_start' &&
        isRecord(event.content_block)
      ) {
        const type = event.content_block.type;
        if (type === 'thinking' || type === 'redacted_thinking')
          return 'reasoning';
        return type === 'tool_use' ? 'tool_arguments' : undefined;
      }
      if (event.type !== 'content_block_delta' || !isRecord(event.delta))
        return undefined;
      const { delta } = event;
      if (delta.type === 'input_json_delta')
        return delta.partial_json ? 'tool_arguments' : undefined;
      if (delta.type === 'thinking_delta')
        return delta.thinking ? 'reasoning' : undefined;
      return delta.type === 'signature_delta' ? 'reasoning' : undefined;
    },
    finish(request) {
      if (!stopped) return undefined;
      const content = Array.from(blocks.values(), block => {
        if (block.content.type === 'text')
          return { ...block.content, text: block.text };
        if (block.content.type === 'tool_use' && block.partialInput)
          return {
            ...block.content,
            input: parseStreamJson(block.partialInput),
          };
        return block.content;
      });
      return parse(
        { type: 'message', content, stop_reason: stopReason, usage },
        request,
      );
    },
  };
}
