import type {
  AppleTurnStage,
  BridgeRequestRecord,
} from './appleTurnNativeModule';
import type { HostGeneration, MeasuredGeneration } from './appleTurnTransport';

export interface MeasuredRequest extends Pick<
  BridgeRequestRecord,
  'evidenceIntentTrace'
> {
  readonly stage: AppleTurnStage;
  readonly method: 'generate' | 'stream';
  readonly tools: readonly string[];
  readonly hasSchema: boolean;
  readonly outcome?: string;
  readonly calledTools?: readonly string[];
  /** Bridge call time: from the app's native call to its reply or last packet. */
  readonly bridgeMs?: number;
  /** One per SDK generation the request started (a tool request's drain included). */
  readonly generations: readonly MeasuredGeneration[];
}

export const ms = (from?: number, to?: number) =>
  from === undefined || to === undefined ? undefined : Math.round(to - from);

export function measureBridgeRequest(
  record: BridgeRequestRecord,
  generations: readonly HostGeneration[],
): MeasuredRequest {
  return {
    stage: record.stage,
    method: record.method,
    tools: record.tools,
    hasSchema: record.hasSchema,
    outcome: record.outcome,
    calledTools: record.calledTools,
    ...(record.evidenceIntentTrace && {
      evidenceIntentTrace: record.evidenceIntentTrace,
    }),
    bridgeMs: ms(record.startedAt, record.endedAt),
    generations: generations
      .filter(generation => generation.bridgeRequestId === record.requestId)
      .map(generation => ({
        index: generation.index,
        sessionId: generation.sessionId,
        route: generation.route,
        nativeTokens: generation.nativeTokens,
        usage: generation.usage,
        firstTokenMs: ms(generation.startedAt, generation.firstTokenAt),
        totalMs: ms(generation.startedAt, generation.endedAt),
        failure: generation.failure,
        failureCategory: generation.failureCategory,
        longestGapMs: generation.longestGapMs,
      })),
  };
}
