import type {
  LiveToolCall,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import {
  ragConversationTask,
  type GroundedRagAnswer,
} from '../ragConversation/task';
import { outsideConsent } from '../conversationTools/declaredToolResults';
import type { LiveCommonTurn } from './liveCommonConversationRun';
import type {
  LiveCommonBatch,
  LiveCommonRegistration,
  nativeLiveCommonConversation,
} from './nativeLiveCommonConversation';
import { ownedLiveTurnCatalog } from './ownedLiveConversationDeclarations';

type Native = NonNullable<ReturnType<typeof nativeLiveCommonConversation>>;
type Workflow = MultiAgentWorkflowOptions<GroundedRagAnswer>;

/** The result of a read that ran nothing. */
export type LiveOutsideConsent = Readonly<
  typeof outsideConsent & { call: LiveToolCall }
>;

/** Admit one read the call's consent version does not cover. The turn opens no
 * data and carries no tool: it only returns the declared result, so the call
 * goes on and nothing is read or sent. */
export function liveOutsideConsentTurn(input: {
  readonly batch: LiveCommonBatch;
  readonly call: LiveToolCall;
  readonly registration: LiveCommonRegistration;
  readonly native: Pick<Native, 'attestTurn'>;
  readonly nativeRetirement: AbortSignal;
  readonly owns: (call: LiveToolCall) => boolean;
  readonly workflow: Pick<Workflow, 'execution' | 'provider' | 'consent'>;
}): LiveCommonTurn | undefined {
  const { batch, call, native, nativeRetirement, registration } = input;
  const owns = () => input.owns(call);
  if (!native.attestTurn(call, ownedLiveTurnCatalog(registration.tools)))
    return;
  return {
    owner: batch.owner,
    nativeRetirement,
    queuedCurrent: owns,
    utterance: { kind: 'context-free', current: owns },
    nativeChallengeCurrent: candidate =>
      stable(candidate) === stable(call) && owns(),
    select: async () => undefined,
    workflow: {
      ...input.workflow,
      initialEvidence: { items: [], coverage: [], conflicts: [] },
      task: ragConversationTask,
      request: '',
      tools: [],
      revalidateEvidence: async () => false,
    },
    outsideConsent: { status: outsideConsent.status, call },
  };
}
