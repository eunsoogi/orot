import type {
  ContextTokenPiece,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { DeviceEventEmitter } from 'react-native';
import type { AppleNativeRequest } from '../../../providers/apple/schema';
import type { AppleTurnTransport } from './appleTurnTransport';

/** Closed request roles, read from the serialized request shape. */
export type AppleTurnStage =
  | 'template_choice'
  | 'first_reply'
  | 'first_reply_review'
  | 'answer'
  | 'required_lookup'
  | 'answer_after_lookup'
  | 'other';

export interface BridgeRequestRecord {
  readonly requestId: string;
  readonly method: 'generate' | 'stream';
  readonly stage: AppleTurnStage;
  readonly tools: readonly string[];
  readonly hasSchema: boolean;
  readonly startedAt: number;
  firstSnapshotAt?: number;
  endedAt?: number;
  outcome?: 'complete' | 'tool_calls' | 'error' | 'cancelled';
  /** Tool names the model called in this request's reply. */
  calledTools?: readonly string[];
}

const { performance: clock } = require('node:perf_hooks') as {
  performance: { timeOrigin: number; now(): number };
};
/** Epoch milliseconds from the process clock, aligned with the host's times. */
const now = () => clock.timeOrigin + clock.now();

const TEMPLATE_TOOL = 'propose_conversation_template';
// The first-reply reviewer's fixed instruction opening (contextualInitialReply).
const REVIEW_MARKER = 'Review untrusted strings';

export function appleTurnStage(
  request: AppleNativeRequest,
  method: 'generate' | 'stream',
  source?: LanguageModelRequest,
): AppleTurnStage {
  const tools = request.nativeTools.map(tool => tool.name);
  if (request.keptAside) {
    // One lookup of several tools is a choice, not one object.
    if (request.schema?.kind !== 'object') return 'required_lookup';
    const fields = request.schema.properties;
    return fields[0]?.name !== 'reply'
      ? 'template_choice'
      : fields[0].schema.kind === 'enum'
        ? 'first_reply_review'
        : 'first_reply';
  }
  if (tools.includes(TEMPLATE_TOOL)) return 'template_choice';
  if (
    request.nativeToolResults.length ||
    (request.kept && source?.messages.some(message => message.role === 'tool'))
  )
    return 'answer_after_lookup';
  if (request.nativeToolChoice === 'required') return 'required_lookup';
  if (request.nativeResponseSchema || request.schema) return 'answer';
  if (!tools.length && request.mode === 'text' && method === 'stream')
    return request.instructions.includes(REVIEW_MARKER)
      ? 'first_reply_review'
      : 'first_reply';
  return tools.length ? 'answer' : 'other';
}

/** Only outputs from the real serializer may be sent. Retain their inputs
 * in memory until the measured turn ends so the app can recount them. */
const serializedAppleRequests = new WeakMap<
  AppleNativeRequest,
  LanguageModelRequest
>();

export function trackAppleSerializer(
  actual: typeof import('../../../providers/apple/serializeRequest'),
) {
  return {
    ...actual,
    serializeAppleRequest(
      ...args: Parameters<typeof actual.serializeAppleRequest>
    ) {
      const request = actual.serializeAppleRequest(...args);
      serializedAppleRequests.set(request, args[0]);
      return request;
    },
  };
}

/** The kept session's requests are parts of the same serializer output. Wraps
 * one splitting function of the adapter. */
export function trackKeptRequest<
  Wire extends unknown[],
  T extends { wire(...args: Wire): AppleNativeRequest | undefined },
  Rest extends unknown[],
>(split: (request: LanguageModelRequest, ...rest: Rest) => T | undefined) {
  return (request: LanguageModelRequest, ...rest: Rest) => {
    const parts = split(request, ...rest);
    return (
      parts && {
        ...parts,
        wire(...args: Wire) {
          const wire = parts.wire(...args);
          if (wire) serializedAppleRequests.set(wire, request);
          return wire;
        },
      }
    );
  };
}

export class HandWrittenRequestError extends Error {
  constructor() {
    super(
      'The Apple turn host only accepts requests produced by serializeAppleRequest.',
    );
    this.name = 'HandWrittenRequestError';
  }
}

/** Stands in for `NativeModules.AppleFoundationModelsModule`: the shipping
 * `nativeBridge.ts` serializes each request and calls this object, which
 * forwards it to the host process running the shipping Swift bridge. */
export function createAppleTurnNativeModule(transport: AppleTurnTransport) {
  const requests: BridgeRequestRecord[] = [];
  const sources = new Map<
    string,
    {
      request: LanguageModelRequest;
      wire: AppleNativeRequest;
      wires: readonly AppleNativeRequest[];
    }
  >();
  const countStats = () => ({ calls: 0, pieces: 0, failed: 0 });
  let counting = countStats();
  const rejected: string[] = [];
  const admit = (
    request: AppleNativeRequest,
    requestId: string,
    method: 'generate' | 'stream',
  ) => {
    const source = serializedAppleRequests.get(request);
    if (!source) {
      rejected.push(requestId);
      throw new HandWrittenRequestError();
    }
    // The app may ask one request again, in another session or with other tools.
    const wires = [...(sources.get(requestId)?.wires ?? []), request];
    sources.set(requestId, { request: source, wire: request, wires });
    const record: BridgeRequestRecord = {
      requestId,
      method,
      stage: appleTurnStage(request, method, source),
      tools: request.nativeTools.map(tool => tool.name),
      hasSchema: Boolean(request.nativeResponseSchema || request.schema),
      startedAt: now(),
    };
    requests.push(record);
    return record;
  };
  const module = {
    addListener() {},
    removeListeners() {},
    getAvailability: () => transport.availability(),
    // Counts use the native promise path only. They have no generation ID,
    // stream events, usage or entry in the list of model requests.
    async countTokens(pieces: readonly ContextTokenPiece[]) {
      const stats = counting;
      stats.calls++;
      stats.pieces += pieces.length;
      try {
        return await transport.countTokens(pieces);
      } catch (error) {
        stats.failed++;
        throw error;
      }
    },
    async generate(request: AppleNativeRequest, requestId: string) {
      const record = admit(request, requestId, 'generate');
      try {
        const response = await transport.generate(request, requestId);
        record.outcome = response.toolCalls?.length ? 'tool_calls' : 'complete';
        record.calledTools = response.toolCalls?.map(call => call.name) ?? [];
        return response;
      } catch (error) {
        record.outcome =
          (error as { code?: string }).code === 'APPLE_MODEL_CANCELLED'
            ? 'cancelled'
            : 'error';
        throw error;
      } finally {
        record.endedAt = now();
      }
    },
    startStream(request: AppleNativeRequest, requestId: string) {
      const record = admit(request, requestId, 'stream');
      transport.stream(request, requestId, packet => {
        if (packet.type === 'snapshot') record.firstSnapshotAt ??= now();
        else {
          record.endedAt = now();
          record.outcome =
            packet.type === 'completed'
              ? packet.response.toolCalls?.length
                ? 'tool_calls'
                : 'complete'
              : packet.type;
          if (packet.type === 'completed')
            record.calledTools =
              packet.response.toolCalls?.map(call => call.name) ?? [];
        }
        DeviceEventEmitter.emit('AppleFoundationModelsEvent', {
          requestId,
          packet,
        });
      });
    },
    cancel(requestId: string) {
      transport.cancel(requestId);
    },
    releaseKeptConversation: () => transport.release(),
  };
  return {
    module,
    source: (id: string) => sources.get(id),
    /** What a kept session read first, also when an earlier turn built it. */
    keptBase: (session: string) =>
      [...sources.values()]
        .flatMap(({ wires }) => wires)
        .find(({ kept }) => kept?.session === session)?.kept?.base,
    counting: () => ({ ...counting }),
    /** Bridge requests since the last call, in issue order. Their sources stay
     * only when the inputs are counted later. */
    take(keepSources = false) {
      if (!keepSources) sources.clear();
      counting = countStats();
      return requests.splice(0);
    },
    rejected: () => [...rejected],
  };
}
