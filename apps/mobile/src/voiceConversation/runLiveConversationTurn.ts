import { AppState } from 'react-native';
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
  const current = () =>
    !signal.aborted &&
    graph.current() &&
    utterance.current() &&
    AppState.currentState === 'active';
  const reprove = async () =>
    current() && (await protectedDataAvailable()) && current();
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
    selected.remoteProcessing !== workflow.execution.remoteProcessing ||
    !(await reprove()) ||
    !canPrepareLiveActions(graph)
  )
    return;
  let decided = false;
  let approved = false;
  const prepared = await prepareConversationMutation(signal, {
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
      async confirmHistorySave(text, approval) {
        if (decided || approval.aborted || !current()) return false;
        decided = true;
        approved =
          (await reprove()) &&
          (await confirm(text, approval)) &&
          !approval.aborted &&
          (await reprove());
        return approved;
      },
    },
  });
  try {
    if (!current() || !('actions' in prepared.execution)) return;
    return await runOwnedLiveGraphTool({
      ...graph,
      current,
      workflow: {
        ...workflow,
        ...prepared.execution,
        // The shared sidecar only stages a nomination. Every durable action
        // must also have consumed this call's explicit, still-current choice.
        async beforeLocalAction(state, actionSignal) {
          if (!approved || actionSignal.aborted || !(await reprove()))
            throw new Error('Live confirmation expired.');
          await workflow.beforeLocalAction?.(state, actionSignal);
          if (!(await reprove())) throw new Error('Live owner retired.');
        },
      },
    });
  } finally {
    prepared.disposeAnswerMemory();
  }
}
