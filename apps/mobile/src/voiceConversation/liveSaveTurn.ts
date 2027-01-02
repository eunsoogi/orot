import {
  bindOwnedLiveStoredTarget,
  type LiveToolCall,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { storedChangeTarget } from '../aiFeatures/integration/storedChangeTarget';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import {
  ragConversationTask,
  type GroundedRagAnswer,
} from '../ragConversation/task';
import { changeDeclaration } from '../conversationTools/changeDeclaration';
import type { LiveChangeWatch } from './liveChangeWatch';
import type { LiveSpokenRequests } from './liveSpokenRequests';
import { ownedLiveTurnCatalog } from './ownedLiveConversationDeclarations';
import type { LiveCommonTurn } from './liveCommonConversationRun';
import type {
  LiveCommonBatch,
  LiveCommonRegistration,
  nativeLiveCommonConversation,
} from './nativeLiveCommonConversation';

type Native = NonNullable<ReturnType<typeof nativeLiveCommonConversation>>;
type Workflow = MultiAgentWorkflowOptions<GroundedRagAnswer>;

/** Admit one registered save. Native attests the whole catalog of the call;
 * the turn carries no read and no writer of its own. A change from the user's
 * own words is bound to the line the app finalized, a save of a stored original to
 * no words at all. */
export function liveSaveTurn(input: {
  readonly batch: LiveCommonBatch;
  readonly call: LiveToolCall;
  readonly data: AiFeatureLocalData;
  readonly openData: () => Promise<AiFeatureLocalData>;
  /** Holds what this call has looked up. */
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly registration: LiveCommonRegistration;
  readonly native: Pick<Native, 'attestTurn'>;
  readonly nativeRetirement: AbortSignal;
  readonly spoken?: Pick<LiveSpokenRequests, 'finalize'>;
  readonly owns: (call: LiveToolCall) => boolean;
  /** Follows the save until its writer takes responsibility. */
  readonly change?: LiveChangeWatch;
  readonly workflow: Pick<Workflow, 'execution' | 'provider' | 'consent'>;
}): LiveCommonTurn | undefined {
  const { batch, call, data, native, nativeRetirement, registration } = input;
  const owns = () => input.owns(call);
  const declaration = registration.tools.find(tool => tool.name === call.name);
  const saysWords = call.name === changeDeclaration.name;
  const spoken = saysWords
    ? input.spoken?.finalize(batch.owner, nativeRetirement)
    : undefined;
  // Without a transcript the turn only reports that nothing was saved.
  const utterance = saysWords
    ? (spoken?.utterance ?? { kind: 'context-free' as const, current: owns })
    : bindOwnedLiveStoredTarget({
        owner: batch.owner,
        toolId: call.name,
        signal: nativeRetirement,
        current: owns,
      });
  if (
    !declaration ||
    !utterance ||
    !native.attestTurn(call, ownedLiveTurnCatalog(registration.tools))
  )
    return;
  input.change?.admitted();
  return {
    owner: spoken?.owner ?? batch.owner,
    nativeRetirement,
    queuedCurrent: owns,
    utterance,
    nativeChallengeCurrent: candidate =>
      stable(candidate) === stable(call) && owns(),
    async select(declarations) {
      return owns() && stable(declarations) === stable([declaration])
        ? batch
        : undefined;
    },
    workflow: {
      ...input.workflow,
      initialEvidence: { items: [], coverage: [], conflicts: [] },
      task: ragConversationTask,
      request: spoken?.utterance.request ?? '',
      tools: [],
      revalidateEvidence: async () => false,
    },
    save: {
      call,
      data,
      openData: input.openData,
      change: input.change,
      ...(saysWords && {
        lines: spoken?.lines ?? [],
        batch: spoken?.batch,
        prior: spoken?.prior,
        lookedUp: id => storedChangeTarget(id, input.registry),
      }),
    },
  };
}
