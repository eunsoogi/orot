import { registeredReadBoundary } from './liveRegisteredReadBoundary';
import type { prepareLiveConversationSearch } from './liveConversationSearch';
import { startLiveCommonHealthTiming } from './liveCommonHealthTiming';
import { recordingChoiceByRequest } from '../conversationTools/savedRecordingTranscriptTool';
import { answerArgumentsNotRun, readsArguments } from './liveArgumentsNotRun';
import { liveReadSelection } from './liveReadSelection';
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
import {
  liveCommonCatalog,
  liveReadOutsideConsent,
} from './liveConversationReadCatalog';
import { liveOutsideConsentTurn } from './liveOutsideConsentTurn';
import { liveCommonCallOwner } from './liveCommonCallOwner';
import { isLiveSaveTool } from './liveSaveCatalog';
import { followPreparation, watchLiveChanges } from './liveChangeWatch';
import { liveSaveTurn } from './liveSaveTurn';
import type { LiveSpokenRequests } from './liveSpokenRequests';
import { prepareLiveSaveSettlement } from './prepareLiveSaveSettlement';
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

export { canonicalLiveCommonRegistration } from './ownedLiveConversationDeclarations';

/** The registered catalog bounds reads independently of result transfer. */
export function createLiveCommonHealthPort(input: {
  readonly native: Native;
  readonly registration: LiveCommonRegistration;
  readonly settings: Extract<LiveResponsesSettings, { kind: 'active' }>;
  readonly search?: Awaited<ReturnType<typeof prepareLiveConversationSearch>>;
  readonly current: () => boolean;
  readonly toolOwnerCurrent: () => boolean;
  readonly protectedDataAvailable: () => Promise<boolean>;
  readonly spoken?: Pick<LiveSpokenRequests, 'finalize'>;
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
  const reads = registration.tools.filter(tool => !isLiveSaveTool(tool.name));
  // Keep evidence aliases across reads of the same call.
  const registry = new LocalEvidenceReferenceRegistry();
  const { spoken, openData } = input;
  const heard = { registry, spoken, openData };
  // One delegation is one spoken request of the user.
  const recordingChoice = recordingChoiceByRequest();
  let retained: CommonHealthSource | undefined;
  const owner = liveCommonCallOwner(
    () => current() && input.toolOwnerCurrent(),
    native.challenge,
  );
  const { owns } = owner;
  const execution = liveCommonExecution(registration);
  return {
    commonToolsPolicy: registration.policy,
    current,
    cancelCurrent: owner.clear,
    protectedDataAvailable: input.protectedDataAvailable,
    subscribe(callId, accept, onLost) {
      const watch = watchLiveChanges(heard, onLost);
      const detach = native.subscribe(
        callId,
        registration,
        catalog.acceptsArguments,
        (batch, refused) => {
          const call = batch.calls[0];
          const nativeRetirement = call && owner.observe(call);
          const change = watch(batch, nativeRetirement, refused);
          if (!call || !nativeRetirement) return;
          const boundary = registeredReadBoundary();
          retained = undefined;
          const notRun = () =>
            answerArgumentsNotRun({ call, registration, native, owns });
          const connect = async () => {
            if (!owns(call)) return;
            // Prove protected ownership before opening local data.
            const ownerReproof = startLiveCommonHealthTiming('owner_reproof');
            if (!(await input.protectedDataAvailable()) || !owns(call)) return;
            ownerReproof();
            const scope = execution(call);
            const turn = {
              ...{ batch, call, registration, native, nativeRetirement, owns },
              workflow: { execution: scope, provider, consent },
            };
            const admit = (own?: Parameters<typeof accept>[0]) =>
              own && accept(own);
            if (liveReadOutsideConsent(registration.policy, call.name))
              return admit(liveOutsideConsentTurn(turn));
            const dataOpen = startLiveCommonHealthTiming('data_open');
            const data = await openData();
            if (!owns(call)) return;
            dataOpen();
            if (isLiveSaveTool(call.name))
              return admit(liveSaveTurn({ ...turn, ...heard, data, change }));
            const selection = liveReadSelection({
              call,
              registration,
              scope,
              owns,
              protectedDataAvailable: input.protectedDataAvailable,
            });
            if (!selection) return;
            let evidenceRead: (() => void) | undefined;
            const invocation: ReturnType<
              typeof bindOwnedLiveConversationInvocation
            > = bindOwnedLiveConversationInvocation({
              data,
              registry,
              recordingChoice: recordingChoice(call.delegationId),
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
                return boundary.check(decision, request);
              },
              startStockRead: () => startLiveCommonHealthTiming('stock_read'),
              didRead(id, result) {
                if (invocation && id === call.name && owns(call)) {
                  retained = {
                    call,
                    data,
                    batch: result,
                    registry,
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
                reads,
              ) ||
              !owns(call)
            )
              return;
            if (!readsArguments(invocation.tools, call)) return notRun();
            const turnCatalog = ownedLiveTurnCatalog(registration.tools);
            accept({
              owner: batch.owner,
              blockedRead: boundary.blockedRead,
              nativeRetirement,
              queuedCurrent: () => owns(call),
              utterance: { kind: 'context-free', current: () => owns(call) },
              nativeChallengeCurrent: candidate =>
                stable(candidate) === stable(call) && owns(call),
              async select(declarations) {
                return owns(call) &&
                  stable(declarations) === stable(reads) &&
                  native.attestTurn(call, turnCatalog) &&
                  owns(call)
                  ? batch
                  : undefined;
              },
              permitsExternalRead: tool => isSearch(tool.id),
              workflow: {
                ...turn.workflow,
                initialEvidence: { items: [], coverage: [], conflicts: [] },
                task: ragConversationTask,
                // This tool is context-free; no finalized transcript is inferred.
                request: '',
                ...invocation,
              },
            });
          };
          followPreparation(refused ? notRun() : connect(), change);
        },
        id => {
          if (owner.call()?.challengeId === id) owner.clear();
        },
      );
      return () => {
        owner.release();
        detach();
      };
    },
    prepareSettlement(result, signal) {
      if (
        result.status === 'stored_save' ||
        result.status === 'outside_consent'
      )
        return prepareLiveSaveSettlement({
          call: owner.call(),
          result,
          signal,
          native,
          owns,
          catalog,
        });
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
