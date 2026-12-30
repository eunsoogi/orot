import { admitLiveSave } from './liveSaveAdmission';
import {
  canPrepareLiveActions,
  runOwnedLiveGraphTool,
  type OwnedLiveGraphToolOptions,
} from '@orot/agent-runtime';
import { prepareConversationMutation } from '../aiFeatures/integration/prepareConversationMutation';
import type { GroundedRagAnswer } from '../ragConversation/task';

type Graph = OwnedLiveGraphToolOptions<GroundedRagAnswer>;
type Mutation = Parameters<typeof prepareConversationMutation>[1];

/** Only the app can supply the matching Conversation session, sources and
 * selection. Never construct those from an audio grant or socket arguments. */
export type LiveMutation = Pick<
  Mutation,
  | 'baseExecution'
  | 'data'
  | 'registry'
  | 'observer'
  | 'selected'
  | 'history'
  | 'remoteMemory'
>;

export async function runLiveConversationTurn(
  graph: Graph,
  mutation: LiveMutation | undefined,
  protectedDataAvailable: () => Promise<boolean>,
) {
  if (graph.workflow.actions?.length) return;
  if (!mutation) return runOwnedLiveGraphTool(graph);
  const { workflow, utterance, signal } = graph;
  const { baseExecution, selected, observer } = mutation;
  // A context-free Live read cannot inherit a writer from a text conversation.
  if (
    !observer ||
    utterance.kind !== 'app-finalized' ||
    !canPrepareLiveActions(graph) ||
    baseExecution.execution !== workflow.execution ||
    baseExecution.provider !== workflow.provider ||
    baseExecution.consent !== workflow.consent ||
    baseExecution.tools !== workflow.tools ||
    selected.provider !== workflow.provider ||
    selected.modelId !== workflow.execution.modelId ||
    selected.recipient !== workflow.execution.recipient ||
    selected.remoteProcessing !== workflow.execution.remoteProcessing
  )
    return;
  const admission = admitLiveSave({
    signal,
    current: () => graph.current() && utterance.current(),
    protectedDataAvailable,
  });
  const { current } = admission;
  let prepared:
    Awaited<ReturnType<typeof prepareConversationMutation>> | undefined;
  try {
    if (!(await admission.reprove()) || !canPrepareLiveActions(graph)) return;
    prepared = await prepareConversationMutation(signal, {
      ...mutation,
      photo: undefined,
      photoEvidence: undefined,
      question: utterance.request,
      observer: {
        ...observer,
        expectedVoiceSelection: {
          providerId: selected.provider.id,
          modelId: selected.modelId,
        },
      },
    });
    if (!current() || !('actions' in prepared.execution)) return;
    return await runOwnedLiveGraphTool({
      ...graph,
      current,
      workflow: {
        ...workflow,
        ...prepared.execution,
        beforeLocalAction: admission.guard(workflow.beforeLocalAction),
      },
    });
  } finally {
    prepared?.disposeAnswerMemory();
  }
}
