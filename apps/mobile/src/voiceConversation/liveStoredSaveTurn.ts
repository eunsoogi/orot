import {
  bindOwnedLiveStoredTarget,
  type LiveToolBatch,
  type LiveToolCall,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import {
  ragConversationTask,
  type GroundedRagAnswer,
} from '../ragConversation/task';
import { ownedLiveTurnCatalog } from './ownedLiveConversationDeclarations';
import type { LiveCommonTurn } from './liveCommonConversationRun';
import type {
  LiveCommonRegistration,
  nativeLiveCommonConversation,
} from './nativeLiveCommonConversation';

type Native = NonNullable<ReturnType<typeof nativeLiveCommonConversation>>;
type Workflow = MultiAgentWorkflowOptions<GroundedRagAnswer>;

/** Admit one registered save. Native attests the whole catalog of the call;
 * the turn carries no read, no request text and no writer of its own. */
export function liveStoredSaveTurn(input: {
  readonly batch: LiveToolBatch;
  readonly call: LiveToolCall;
  readonly data: AiFeatureLocalData;
  readonly registration: LiveCommonRegistration;
  readonly native: Pick<Native, 'attestTurn'>;
  readonly nativeRetirement: AbortSignal;
  readonly owns: (call: LiveToolCall) => boolean;
  readonly workflow: Pick<Workflow, 'execution' | 'provider' | 'consent'>;
}): LiveCommonTurn | undefined {
  const { batch, call, data, native, nativeRetirement, registration } = input;
  const owns = () => input.owns(call);
  const declaration = registration.tools.find(tool => tool.name === call.name);
  const utterance = bindOwnedLiveStoredTarget({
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
  return {
    owner: batch.owner,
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
      request: '',
      tools: [],
      revalidateEvidence: async () => false,
    },
    storedSave: { call, data },
  };
}
