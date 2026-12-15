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
): AppleTurnStage {
  const tools = request.nativeTools.map(tool => tool.name);
  if (tools.includes(TEMPLATE_TOOL)) return 'template_choice';
  if (request.nativeToolResults.length) return 'answer_after_lookup';
  if (request.nativeToolChoice === 'required') return 'required_lookup';
  if (request.nativeResponseSchema || request.schema) return 'answer';
  if (!tools.length && request.mode === 'text' && method === 'stream')
    return request.instructions.includes(REVIEW_MARKER)
      ? 'first_reply_review'
      : 'first_reply';
  return tools.length ? 'answer' : 'other';
}

/** Payloads the app's own `serializeAppleRequest` returned in this process. */
export const serializedAppleRequests = new WeakSet<object>();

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
  const rejected: string[] = [];
  const admit = (
    request: AppleNativeRequest,
    requestId: string,
    method: 'generate' | 'stream',
  ) => {
    if (!serializedAppleRequests.has(request)) {
      rejected.push(requestId);
      throw new HandWrittenRequestError();
    }
    const record: BridgeRequestRecord = {
      requestId,
      method,
      stage: appleTurnStage(request, method),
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
  };
  return {
    module,
    /** Bridge requests since the last call, in issue order. */
    take() {
      return requests.splice(0);
    },
    rejected: () => [...rejected],
  };
}
