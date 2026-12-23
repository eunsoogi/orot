import type {
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { createChatGPTPlanProvider } from '@orot/provider-openai';
import { FakeBridge } from '../../../../../packages/provider-openai/__tests__/providerTestSupport';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import type { ApiKeyProviderId } from '../../providers/apiKey/apiKeyProviderTypes';
import {
  deliverPacket,
  observeBridge,
} from '../../providers/apiKey/testSupport/httpStreamBridge';
import {
  streamFrame,
  streamKey,
} from '../../providers/apiKey/testSupport/syntheticApiKeyStream';

/** The remote production adapters over deterministic transport doubles. Each
 * double can stay silent, send a keep-alive or send one unit of model output. */
export type Kind = 'text' | 'reasoning' | 'tool_arguments';
export interface Route {
  readonly provider: LanguageModelProvider;
  readonly kinds: readonly Kind[];
  started(): number;
  cancelled(): number;
  progress(kind: Kind): void;
  /** Transport or metadata traffic that is not model output. */
  keepAlive(): void;
  complete(text: string): void;
  /** A reply for the first, already stopped request. */
  late(): void;
}

export const request: LanguageModelRequest = {
  messages: [{ role: 'user', content: 'Synthetic question.' }],
};

export function chatGPT(): Route {
  const ids: string[] = [];
  const bridge = new FakeBridge(async id => {
    ids.push(id);
  });
  const emit = (event: Parameters<FakeBridge['emit']>[0]) => bridge.emit(event);
  const current = () => ids.at(-1)!;
  return {
    provider: createChatGPTPlanProvider({
      bridge,
      issuedClientID: 'synthetic',
      model: bridge.models[0]!,
    }),
    kinds: ['text', 'reasoning', 'tool_arguments'],
    started: () => ids.length,
    cancelled: () => bridge.cancelled.length,
    progress(kind) {
      const requestId = current();
      if (kind === 'text') emit({ requestId, type: 'text_delta', text: '.' });
      else emit({ requestId, type: 'progress', kind });
    },
    keepAlive: () =>
      emit({
        requestId: current(),
        type: 'response_started',
        responseId: 'resp_synthetic',
      }),
    complete: text => emit({ requestId: current(), type: 'completed', text }),
    late: () => emit({ requestId: ids[0]!, type: 'completed', text: 'late' }),
  };
}

/** Claude and Gemini also expose what the native transport was asked to do. */
export interface ApiKeyRoute extends Route {
  /** The `watchedAnswer` flag of each native start, in order. */
  watchedFlags(): readonly boolean[];
  /** The native transport timed out on a watched reply. */
  transportStall(): void;
}

export function apiKey(id: ApiKeyProviderId): ApiKeyRoute {
  const native = observeBridge();
  const ids: string[] = [];
  const watched: boolean[] = [];
  const cancelled: string[] = [];
  native.start.mockImplementation((requestId: string, ...rest: unknown[]) => {
    ids.push(requestId);
    watched.push(rest[3] === true);
    if (id === 'anthropic-api')
      deliverPacket(
        requestId,
        streamFrame({
          type: 'message_start',
          message: { type: 'message', usage: { input_tokens: 1 } },
        }),
      );
  });
  native.cancel.mockImplementation((requestId: string) => {
    cancelled.push(requestId);
  });
  const open = new Set<string>();
  const send = (frame: unknown) =>
    deliverPacket(ids.at(-1)!, streamFrame(frame));
  const claudeBlock = (kind: Kind) => {
    const index = ['text', 'reasoning', 'tool_arguments'].indexOf(kind);
    if (open.has(kind)) return index;
    open.add(kind);
    send({
      type: 'content_block_start',
      index,
      content_block:
        kind === 'text'
          ? { type: 'text', text: '' }
          : kind === 'reasoning'
            ? { type: 'thinking', thinking: '' }
            : {
                type: 'tool_use',
                id: 'call-1',
                name: 'read_records',
                input: {},
              },
    });
    return index;
  };
  return {
    provider: createApiKeyLanguageModelProvider({
      descriptor: apiKeyProviderDescriptor(id)!,
      modelId: 'synthetic-model',
      modelDisplayName: 'Synthetic',
      requestKey: async () => streamKey,
    }),
    kinds: ['text', 'reasoning', 'tool_arguments'],
    started: () => ids.length,
    cancelled: () => cancelled.length,
    watchedFlags: () => watched,
    transportStall: () => deliverPacket(ids.at(-1)!, { type: 'stalled' }),
    progress(kind) {
      if (id === 'gemini-api') {
        const part =
          kind === 'text'
            ? { text: '.' }
            : kind === 'reasoning'
              ? { thought: true, text: 'private' }
              : { functionCall: { name: 'read_records', args: {} } };
        send({ candidates: [{ content: { parts: [part] } }] });
        return;
      }
      const opened = open.has(kind);
      const index = claudeBlock(kind);
      send({
        type: 'content_block_delta',
        index,
        delta:
          kind === 'text'
            ? { type: 'text_delta', text: '.' }
            : kind === 'reasoning'
              ? { type: 'thinking_delta', thinking: 'private' }
              : // Whitespace after the first object keeps the input valid JSON.
                { type: 'input_json_delta', partial_json: opened ? ' ' : '{}' },
      });
    },
    keepAlive() {
      // An SSE comment, then a vendor keep-alive or metadata frame.
      deliverPacket(ids.at(-1)!, { type: 'lines', lines: [': heartbeat', ''] });
      send(
        id === 'gemini-api'
          ? { usageMetadata: { promptTokenCount: 1 } }
          : { type: 'ping' },
      );
    },
    complete(text) {
      if (id === 'gemini-api')
        send({
          candidates: [
            { content: { parts: [{ text }] }, finishReason: 'STOP' },
          ],
        });
      else {
        const index = claudeBlock('text');
        send({
          type: 'content_block_delta',
          index,
          delta: { type: 'text_delta', text },
        });
        for (const kind of open)
          send({
            type: 'content_block_stop',
            index: ['text', 'reasoning', 'tool_arguments'].indexOf(kind),
          });
        send({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
        send({ type: 'message_stop' });
      }
      deliverPacket(ids.at(-1)!, { type: 'end' });
    },
    late() {
      deliverPacket(ids[0]!, streamFrame({ candidates: [] }));
      deliverPacket(ids[0]!, { type: 'end' });
    },
  };
}
