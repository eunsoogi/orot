import type { prepareLiveConversationSearch } from './liveConversationSearch';
import { startLiveCommonHealthTiming } from './liveCommonHealthTiming';
import type { LiveToolCall } from '@orot/agent-runtime';
import { prepareOwnedConversationReadSelection } from '../conversationTools/ownedConversationReadSelection';
import { bindOwnedLiveConversationInvocation } from './ownedLiveConversationInvocation';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import { ragConversationTask } from '../ragConversation/task';
import { liveConversationToolsAuthorization } from '../voiceSettings/liveConversationToolsAuthorization';
import type { LiveResponsesSettings } from '../voiceSettings/liveResponsesSettings';
import {
  matchesOwnedLiveConversationDeclarations,
  ownedLiveTurnCatalog,
  permitsRegisteredLiveTool,
} from './ownedLiveConversationDeclarations';
import { liveCommonCatalog } from './liveConversationReadCatalog';
import { liveCommonExecution, liveCommonProvider } from './liveCommonPortScope';
import type { LiveCommonConversationPort } from './liveCommonConversationRun';
import {
  type LiveCommonRegistration,
  type nativeLiveCommonConversation,
} from './nativeLiveCommonConversation';
import {
  prepareLiveCommonHealthSettlement,
  type CommonHealthSource,
} from './prepareLiveCommonHealthSettlement';

type Native = NonNullable<ReturnType<typeof nativeLiveCommonConversation>>;
type Active = Extract<LiveResponsesSettings, { kind: 'active' }>;

export { canonicalLiveCommonRegistration } from './ownedLiveConversationDeclarations';

/** Use the stock Chat invocation behind the current native manifest. The
 * registration's consent version selects its catalog and result scope: v3
 * stays health-only and v4 adds the eight canonical reads. Lookup availability
 * does not widen model consent, native output authority, or action scope. */
export function createLiveCommonHealthPort(input: {
  readonly native: Native;
  readonly registration: LiveCommonRegistration;
  readonly settings: Active;
  readonly search?: Awaited<ReturnType<typeof prepareLiveConversationSearch>>;
  readonly current: () => boolean;
  readonly toolOwnerCurrent: () => boolean;
  readonly protectedDataAvailable: () => Promise<boolean>;
  readonly openData: () => Promise<AiFeatureLocalData>;
}): LiveCommonConversationPort {
  const { native, registration, settings } = input;
  const current = () =>
    input.current() &&
    settings.current() &&
    settings.commonToolsPolicy === registration.policy;
  const consent = liveConversationToolsAuthorization(settings, current);
  const provider = liveCommonProvider(registration);
  const isSearch = (id: string) =>
    input.search?.tools.some(candidate => candidate.id === id) === true;
  const catalog = liveCommonCatalog(registration.policy);
  // One call keeps one alias registry, so an artifact source tool can follow
  // an evidenceId that an earlier read of the same call disclosed.
  const registry = new LocalEvidenceReferenceRegistry();
  let observed: LiveToolCall | undefined;
  let retirement: AbortController | undefined;
  let retained: CommonHealthSource | undefined;
  const retired = new Set<string>();
  const retireObserved = () => {
    const pending = retirement;
    observed = undefined;
    retained = undefined;
    retirement = undefined;
    pending?.abort();
  };
  const clear = () => {
    if (observed) retired.add(observed.challengeId);
    retireObserved();
  };
  const owns = (call: LiveToolCall) =>
    current() &&
    input.toolOwnerCurrent() &&
    call === observed &&
    native.challenge(call);
  const execution = liveCommonExecution(registration);
  return {
    commonToolsPolicy: registration.policy,
    current,
    cancelCurrent: clear,
    protectedDataAvailable: input.protectedDataAvailable,
    subscribe(callId, accept) {
      const detach = native.subscribe(
        callId,
        registration,
        catalog.acceptsArguments,
        batch => {
          const call = batch.calls[0];
          if (
            !call ||
            !current() ||
            !input.toolOwnerCurrent() ||
            retired.has(call.challengeId) ||
            (observed && owns(observed))
          )
            return;
          observed = call;
          // A normal successor can arrive before the acknowledged predecessor's
          // bridge promise resolves; only explicit retirement cancels that owner.
          const ownerRetirement = new AbortController();
          retirement = ownerRetirement;
          retained = undefined;
          const connect = async () => {
            if (!owns(call)) return;
            // This protected owner check precedes SQL/data opening and is not
            // part of the stock evidence read or the serialized tool queue.
            const ownerReproof = startLiveCommonHealthTiming('owner_reproof');
            if (!(await input.protectedDataAvailable()) || !owns(call)) return;
            ownerReproof();
            const dataOpen = startLiveCommonHealthTiming('data_open');
            const data = await input.openData();
            if (!owns(call)) return;
            dataOpen();
            const scope = execution(call);
            const declaration = registration.tools.find(
              candidate => candidate.name === call.name,
            );
            const selection =
              declaration &&
              prepareOwnedConversationReadSelection({
                declaration,
                operationRunId: scope.operationRunId,
                allowedScope: scope.allowedScope,
                admittedArguments: call.args,
                current: () => owns(call),
                protectedDataAvailable: input.protectedDataAvailable,
              });
            if (!selection) return;
            let evidenceRead: (() => void) | undefined;
            const invocation: ReturnType<
              typeof bindOwnedLiveConversationInvocation
            > = bindOwnedLiveConversationInvocation({
              data,
              registry,
              search: input.search,
              current: () => owns(call),
              ...selection,
              // Whole registered catalog; beforeRead admits only call.name.
              permits: permitsRegisteredLiveTool(
                registration.tools,
                scope.allowedScope.sourceKinds,
              ),
              async beforeRead(signal, request, tool) {
                evidenceRead = startLiveCommonHealthTiming('evidence_lookup');
                const proof = await selection.beforeRead(signal, request, tool);
                if (!proof) return false;
                // Search adapters reprove their own recipient and query grants.
                if (isSearch(tool.id)) return proof;
                const decision = await consent.reviewRead({
                  registration,
                  tool,
                  request,
                  current: proof.current,
                  protectedDataAvailable: input.protectedDataAvailable,
                });
                return decision.status === 'allowed' &&
                  decision.request === request
                  ? { current: decision.current }
                  : false;
              },
              startStockRead: () => startLiveCommonHealthTiming('stock_read'),
              didRead(id, result) {
                if (invocation && id === call.name && owns(call)) {
                  retained = {
                    call,
                    data,
                    batch: result,
                    revalidateEvidence: invocation.revalidateEvidence,
                  };
                  evidenceRead?.();
                  evidenceRead = undefined;
                }
              },
            });
            if (
              !invocation ||
              !matchesOwnedLiveConversationDeclarations(
                invocation.tools,
                registration.tools,
              ) ||
              !owns(call)
            )
              return;
            const turnCatalog = ownedLiveTurnCatalog(
              invocation.tools,
              registration.tools,
            );
            accept({
              owner: batch.owner,
              nativeRetirement: ownerRetirement.signal,
              queuedCurrent: () => owns(call),
              utterance: { kind: 'context-free', current: () => owns(call) },
              nativeChallengeCurrent: candidate =>
                stable(candidate) === stable(call) && owns(call),
              async select(declarations) {
                return owns(call) &&
                  stable(declarations) === stable(registration.tools) &&
                  native.attestTurn(call, turnCatalog) &&
                  owns(call)
                  ? batch
                  : undefined;
              },
              permitsExternalRead: tool => isSearch(tool.id),
              workflow: {
                execution: scope,
                initialEvidence: { items: [], coverage: [], conflicts: [] },
                provider,
                task: ragConversationTask,
                // This tool is context-free; no finalized transcript is inferred.
                request: '',
                consent,
                ...invocation,
              },
            });
          };
          connect().catch(() => undefined);
        },
        id => {
          if (observed?.challengeId === id) clear();
        },
      );
      return () => {
        retireObserved();
        detach();
      };
    },
    prepareSettlement(result, signal) {
      return prepareLiveCommonHealthSettlement({
        source: retained,
        result,
        signal,
        native,
        owns,
        protectedDataAvailable: input.protectedDataAvailable,
        execution: liveCommonExecution(registration, true),
        consent,
        catalog,
      });
    },
  };
}
