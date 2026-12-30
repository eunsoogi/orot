import { startLiveCommonHealthTiming } from './liveCommonHealthTiming';
import {
  authorizeModelCall,
  type EvidenceBatch,
  type ExecutionConsentPort,
  type LiveToolCall,
  type MultiAgentExecutionIdentity,
} from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import type { LiveCommonConversationPort } from './liveCommonConversationRun';
import type { nativeLiveCommonConversation } from './nativeLiveCommonConversation';
import type { liveCommonCatalog } from './liveConversationReadCatalog';
import { canonicalLiveHealthPayload } from './canonicalLiveHealthPayload';
import { canonicalLiveReadPayload } from './canonicalLiveReadPayload';
import { healthContextToolDefinition } from '../conversationTools/healthContextToolDefinition';
import { recordCallDelivery } from './liveCallDeliveries';

type Native = NonNullable<ReturnType<typeof nativeLiveCommonConversation>>;
export type CommonHealthSource = Readonly<{
  call: LiveToolCall;
  data: AiFeatureLocalData;
  batch: EvidenceBatch;
  registry: LocalEvidenceReferenceRegistry;
}>;

/** Only the same admitted handle can recover the existing canonical health
 * projection. The result read at the call
 * is sent; later record changes do not withdraw it. */
export function prepareLiveCommonHealthSettlement(input: {
  readonly source?: CommonHealthSource;
  readonly result: Parameters<
    LiveCommonConversationPort['prepareSettlement']
  >[0];
  readonly signal: AbortSignal;
  readonly native: Pick<Native, 'claim' | 'settle'>;
  readonly owns: (call: LiveToolCall) => boolean;
  readonly protectedDataAvailable: () => Promise<boolean>;
  readonly execution: (call: LiveToolCall) => MultiAgentExecutionIdentity;
  readonly consent: ExecutionConsentPort;
  /** The catalog of the registration's consent version. */
  readonly catalog: Pick<ReturnType<typeof liveCommonCatalog>, 'acceptsResult'>;
}): ReturnType<LiveCommonConversationPort['prepareSettlement']> {
  return prepare(input);
}

async function prepare({
  source,
  result,
  signal,
  native,
  owns,
  protectedDataAvailable,
  execution,
  consent,
  catalog,
}: Parameters<typeof prepareLiveCommonHealthSettlement>[0]): ReturnType<
  LiveCommonConversationPort['prepareSettlement']
> {
  if (
    result.status !== 'evidence_references' ||
    !source ||
    result.call.challengeId !== source.call.challengeId ||
    result.call.toolCallId !== source.call.toolCallId ||
    !owns(source.call) ||
    signal.aborted
  )
    return;
  const { call } = source;
  const resultProjection = startLiveCommonHealthTiming('result_projection');
  const projected =
    call.name === healthContextToolDefinition('rag').id
      ? canonicalLiveHealthPayload(source.batch)
      : canonicalLiveReadPayload(call.name, source.batch);
  // The graph result names every item of the read; a projection may send
  // fewer of them, but never another read's items.
  if (
    !projected ||
    !hasMatchingEvidence(
      result.result,
      source.batch.items.map(item => item.evidenceId),
    )
  )
    return;
  const { payload, serialized } = projected;
  if (!catalog.acceptsResult(call.name, serialized)) return;
  resultProjection();
  const request: LanguageModelRequest = {
    messages: [{ role: 'tool', toolCallId: call.toolCallId, result: payload }],
  };
  const scope = execution(call);
  const resultConfirmation = startLiveCommonHealthTiming('result_confirmation');
  const grant = await authorizeModelCall(request, scope, consent, signal);
  if (grant.status !== 'authorized' || signal.aborted || !owns(call)) return;
  resultConfirmation();
  const remoteCurrent = () =>
    !signal.aborted && owns(call) && grant.isCurrent();
  return {
    remoteCurrent,
    async settle(queuedCurrent) {
      if (!(await protectedDataAvailable()) || !remoteCurrent()) return;
      const sent = new Set(payload.items.map(item => item.evidenceId));
      const delivery = await recordCallDelivery({
        ...source,
        references: source.batch.items.filter(item =>
          sent.has(item.evidenceId),
        ),
      });
      const stop = new AbortController();
      const abort = () => stop.abort();
      signal.addEventListener('abort', abort, { once: true });
      const revoke = grant.subscribeInvalidation(abort);
      if (signal.aborted) abort();
      let retire: (() => void) | undefined;
      try {
        if (
          stop.signal.aborted ||
          !remoteCurrent() ||
          !queuedCurrent() ||
          !grant.consume(request, scope, signal)
        )
          return false;
        const release = native.claim(call, serialized);
        if (!release) return false;
        let claimed = true;
        retire = () => {
          if (!claimed) return;
          claimed = false;
          release();
        };
        stop.signal.addEventListener('abort', retire, { once: true });
        if (stop.signal.aborted || !owns(call)) return false;
        // The native implementation resolves only after its owned
        // continuation send callback, not after provider/audio output.
        const nativeHandoff = startLiveCommonHealthTiming('native_handoff');
        delivery.giving();
        const delivered = await native.settle(call, serialized);
        if (delivered && !stop.signal.aborted) nativeHandoff();
        return delivered;
      } finally {
        if (retire) {
          stop.signal.removeEventListener('abort', retire);
          retire();
        }
        revoke();
        signal.removeEventListener('abort', abort);
        await delivery.settled();
      }
    },
  };
}

function hasMatchingEvidence(result: unknown, ids: readonly string[]) {
  if (!result || typeof result !== 'object') return false;
  const { contentLocation, evidenceIds } = result as Record<string, unknown>;
  return (
    contentLocation === 'current_task_messages' &&
    stable(evidenceIds) === stable(ids)
  );
}
