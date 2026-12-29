import { startLiveCommonHealthTiming } from './liveCommonHealthTiming';
import {
  authorizeModelCall,
  type EvidenceBatch,
  type EvidenceReference,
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
import { stageLiveResponsesResult } from './stageLiveResponsesResult';

type Native = NonNullable<ReturnType<typeof nativeLiveCommonConversation>>;
export type CommonHealthSource = Readonly<{
  call: LiveToolCall;
  data: AiFeatureLocalData;
  batch: EvidenceBatch;
  registry: LocalEvidenceReferenceRegistry;
  revalidateEvidence(
    references: readonly EvidenceReference[],
    signal: AbortSignal,
  ): Promise<boolean>;
}>;

/** Only the same admitted handle can recover the existing canonical health
 * projection. Keep source and Settings leases until native retires its claim. */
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
      // Written before the proof is borrowed, because any write ends a proof.
      const sent = new Set(payload.items.map(item => item.evidenceId));
      const delivery = await recordCallDelivery({
        ...source,
        references: source.batch.items.filter(item =>
          sent.has(item.evidenceId),
        ),
        signal,
      });
      const proof = source.data.borrowLiveHealthProof?.();
      if (!proof) {
        await delivery.settled();
        return;
      }
      const stop = new AbortController();
      const abort = () => stop.abort();
      signal.addEventListener('abort', abort, { once: true });
      const revoke = grant.subscribeInvalidation(abort);
      if (signal.aborted) abort();
      let delivered = false;
      try {
        await stageLiveResponsesResult({
          id: call.toolCallId,
          output: serialized,
          proof,
          signal: stop.signal,
          current: () => remoteCurrent() && queuedCurrent(),
          async reproveSource() {
            const sourceReproof = startLiveCommonHealthTiming('source_reproof');
            const reproved =
              (await protectedDataAvailable()) &&
              owns(call) &&
              (await source.revalidateEvidence(
                source.batch.items,
                stop.signal,
              ));
            if (reproved && !stop.signal.aborted) sourceReproof();
            return reproved;
          },
        }).admit(async bytes => {
          if (!queuedCurrent() || !grant.consume(request, scope, signal))
            return;
          const release = native.claim(call, bytes, proof.beforeDispatch);
          if (!release) return;
          let claimed = true;
          const retire = () => {
            if (!claimed) return;
            claimed = false;
            release();
          };
          stop.signal.addEventListener('abort', retire, { once: true });
          try {
            if (owns(call) && !stop.signal.aborted && proof.current()) {
              // The native implementation resolves only after its owned
              // continuation send callback, not after provider/audio output.
              const nativeHandoff =
                startLiveCommonHealthTiming('native_handoff');
              delivery.giving();
              delivered = await native.settle(call, bytes);
              if (delivered && !stop.signal.aborted) nativeHandoff();
            }
          } finally {
            stop.signal.removeEventListener('abort', retire);
            retire();
          }
        });
      } finally {
        revoke();
        signal.removeEventListener('abort', abort);
        await delivery.settled();
      }
      return delivered;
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
