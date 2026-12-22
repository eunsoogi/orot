import { bindLiveSaveConfirmation } from './liveSaveConfirmation';
import {
  canPrepareLiveActions,
  runOwnedLiveGraphTool,
  type OwnedLiveGraphToolOptions,
} from '@orot/agent-runtime';
import { prepareConversationMutation } from '../aiFeatures/integration/prepareConversationMutation';
import type { GroundedRagAnswer } from '../ragConversation/task';
import type { confirmHistorySave } from '../ragConversation/confirmHistorySave';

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
  | 'remoteAnswerMemory'
>;

export async function runLiveConversationTurn(
  graph: Graph,
  mutation: LiveMutation | undefined,
  confirm: typeof confirmHistorySave | undefined,
  protectedDataAvailable: () => Promise<boolean>,
) {
  if (graph.workflow.actions?.length) return;
  if (!mutation) return runOwnedLiveGraphTool(graph);
  const { workflow, utterance, signal } = graph;
  const { baseExecution, selected, observer } = mutation;
  // A context-free Live read cannot inherit a writer from a text conversation.
  if (
    !confirm ||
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
  const approval = bindLiveSaveConfirmation({
    signal,
    current: () => graph.current() && utterance.current(),
    confirm,
    protectedDataAvailable,
  });
  const { current } = approval;
  let prepared:
    Awaited<ReturnType<typeof prepareConversationMutation>> | undefined;
  try {
    if (!(await approval.reprove()) || !canPrepareLiveActions(graph)) return;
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
        confirmHistorySave: approval.confirmHistorySave,
      },
    });
    if (!current() || !('actions' in prepared.execution)) return;
    return await runOwnedLiveGraphTool({
      ...graph,
      current,
      workflow: {
        ...workflow,
        ...prepared.execution,
        beforeLocalAction: approval.guard(workflow.beforeLocalAction),
      },
    });
  } finally {
    prepared?.disposeAnswerMemory();
    approval.dispose();
  }
}
