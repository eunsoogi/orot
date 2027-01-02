import type {
  ContextTokenPiece,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { DeviceEventEmitter } from 'react-native';
import type { AppleNativeRequest } from '../../../providers/apple/schema';
import type { AppleTurnTransport } from './appleTurnTransport';
import type { ConversationEvidenceIntent } from '@orot/agent-runtime';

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
  evidenceIntentTrace?: {
    proposed?: ConversationEvidenceIntent;
    applied?: ConversationEvidenceIntent;
  };
}

const { performance: clock } = require('node:perf_hooks') as {
  performance: { timeOrigin: number; now(): number };
};
/** Epoch milliseconds from the process clock, aligned with the host's times. */
const now = () => clock.timeOrigin + clock.now();

const TEMPLATE_TOOL = 'propose_conversation_template';
// The first-reply reviewer's fixed instruction opening (contextualInitialReply).
const REVIEW_MARKER = 'Review untrusted strings';
const intentMarkers = {
  'record-aggregate':
    'Current question asks for a personal-record aggregate or comparison.',
  'record-detail': 'Current question asks for individual personal entries.',
  'general-knowledge':
    'Current question asks for general information, not personal records.',
  social: 'Current turn is social dialogue, not a record question.',
} as const;
function appliedIntent(
  instructions: string,
): ConversationEvidenceIntent | undefined {
  const entries = Object.entries(intentMarkers).filter(([, marker]) =>
    instructions.includes(marker),
  );
  return entries.length === 1
    ? (entries[0]![0] as keyof typeof intentMarkers)
    : undefined;
}
function proposedIntent(
  value: unknown,
): ConversationEvidenceIntent | undefined {
  return value === 'uncertain'
    ? value
    : (Object.keys(intentMarkers).find(kind => kind === value) as
        keyof typeof intentMarkers | undefined);
}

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
  const sources = new Map<string, LanguageModelRequest>();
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
    sources.set(requestId, source);
    const stage = appleTurnStage(request, method);
    const applied =
      stage === 'answer' || stage === 'answer_after_lookup'
        ? appliedIntent(request.instructions)
        : undefined;
    const record: BridgeRequestRecord = {
      requestId,
      method,
      stage,
      ...(applied && { evidenceIntentTrace: { applied } }),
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
        if (
          record.stage === 'template_choice' &&
          response.toolCalls.length === 1
        ) {
          const [call] = response.toolCalls;
          const proposed =
            call?.name === TEMPLATE_TOOL &&
            proposedIntent(call.arguments?.evidenceIntent);
          if (proposed) record.evidenceIntentTrace = { proposed };
        }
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
    source: (id: string) => sources.get(id),
    counting: () => ({ ...counting }),
    /** Inspect bridge metadata while app request pieces are still available for token recount. */
    peek: (): readonly BridgeRequestRecord[] => [...requests],
    /** Bridge requests since the last call, in issue order. */
    take() {
      sources.clear();
      counting = countStats();
      return requests.splice(0);
    },
    rejected: () => [...rejected],
  };
}
