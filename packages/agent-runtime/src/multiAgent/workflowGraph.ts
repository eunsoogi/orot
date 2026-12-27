import { createActionNodes } from './actionNodes';
import { executeInitialEvidenceSearch } from './initialEvidenceSearch';
import { END, START, StateGraph } from '@langchain/langgraph/web';
import type { MultiAgentWorkflowOptions } from './contracts';
import { completeState, type RuntimeContext } from './runtimeContext';
import { createNodes } from './nodes';
import { pauseBoundaryWrapper } from './workflowPause';
import { MultiAgentState, routeForPhase, workflowNodeRoutes, type WorkflowState } from './state';

export function makeGraph<TResult>(
  context: RuntimeContext<TResult>,
  graphOptions: Pick<MultiAgentWorkflowOptions<TResult>, 'checkpointer' | 'store'> & {
    readonly endAfterOwnedTool?: true;
  } = {},
) {
  const nodes = createNodes(context);
  const actions = createActionNodes(context);
  const wrap = pauseBoundaryWrapper(context);
  // A finished run always ends, whatever phase or wait is still recorded. Interactive runs have
  // no step limit, so a finished state that repeated a step would never stop writing checkpoints.
  const route = (state: WorkflowState) => (state.terminal ? 'stop' : routeForPhase(state.phase));
  /** An undispatched operation that waits for a decision re-enters its own node. */
  const waitAt =
    <Node extends string>(node: Node) =>
    (state: WorkflowState) =>
      state.awaitingAuthorization && !state.terminal ? node : route(state);
  // Persist initial channels before a requested drain; no provider/tool runs in this node.
  return (
    new StateGraph(MultiAgentState)
      .addNode(
        'checkpointStart',
        wrap(() => ({})),
      )
      // Drain only at node boundaries; pending or committed mutations remain fail-closed.
      .addNode('prepareAction', wrap(actions.prepareAction))
      .addNode('executeAction', wrap(actions.executeAction))
      .addNode(
        'prepareResponder',
        wrap((state) => nodes.prepareResponder(state)),
      )
      .addNode('invokeResponder', wrap(nodes.invokeResponder))
      .addNode('prepareResearcher', wrap(nodes.prepareResearcher))
      .addNode('invokeResearcher', wrap(nodes.invokeResearcher))
      .addNode('prepareSearch', wrap(nodes.prepareSearch))
      .addNode(
        'executeSearch',
        wrap((state, runtime) =>
          state.initialSearchStatus === 'pending'
            ? executeInitialEvidenceSearch(context, state, runtime, nodes.executeSearch)
            : nodes.executeSearch(state, runtime),
        ),
      )
      .addNode(
        'prepareRevision',
        wrap((state) =>
          graphOptions.endAfterOwnedTool ? completeState() : nodes.prepareRevision(state),
        ),
      )
      .addNode('invokeRevision', wrap(nodes.invokeRevision))
      .addEdge(START, 'checkpointStart')
      .addConditionalEdges('checkpointStart', route, workflowNodeRoutes)
      .addConditionalEdges('prepareAction', (state) => (state.terminal ? END : 'executeAction'))
      .addConditionalEdges('executeAction', waitAt('executeAction'), {
        ...workflowNodeRoutes,
        executeAction: 'executeAction',
      })
      .addConditionalEdges('prepareResponder', (state) =>
        state.terminal ? END : 'invokeResponder',
      )
      .addConditionalEdges('invokeResponder', waitAt('invokeResponder'), {
        ...workflowNodeRoutes,
        invokeResponder: 'invokeResponder',
      })
      .addConditionalEdges('prepareResearcher', (state) =>
        state.terminal ? END : 'invokeResearcher',
      )
      .addConditionalEdges('invokeResearcher', waitAt('invokeResearcher'), {
        ...workflowNodeRoutes,
        invokeResearcher: 'invokeResearcher',
      })
      .addConditionalEdges('prepareSearch', (state) => (state.terminal ? END : 'executeSearch'))
      .addConditionalEdges('executeSearch', waitAt('executeSearch'), {
        ...workflowNodeRoutes,
        executeSearch: 'executeSearch',
      })
      .addConditionalEdges('prepareRevision', (state) => (state.terminal ? END : 'invokeRevision'))
      .addConditionalEdges('invokeRevision', waitAt('invokeRevision'), {
        ...workflowNodeRoutes,
        invokeRevision: 'invokeRevision',
      })
      .compile({ store: graphOptions.store, checkpointer: graphOptions.checkpointer })
  );
}
