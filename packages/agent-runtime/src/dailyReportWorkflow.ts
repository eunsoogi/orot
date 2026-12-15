import { Annotation, END, START, StateGraph } from '@langchain/langgraph/web';

/**
 * Daily generation shares one graph across remote, on-device and document runs.
 * Only the transition crosses graph channels. Keep the selected adapter, protected
 * snapshots, live consent and the result local to this invocation, without a
 * checkpointer or retries. The feature owns each stop and the single save.
 */
export async function runDailyReportWorkflow<
  Prepared extends { status: 'prepared' },
  Analyzed extends { status: 'selected' },
  Failure extends { status: 'failed' },
  Result,
>(steps: {
  prepare(): Promise<Prepared | Failure>;
  analyze(prepared: Prepared): Promise<Analyzed | Failure>;
  publish(prepared: Prepared, analysis: Analyzed): Promise<Result>;
}): Promise<Result | Failure> {
  const State = Annotation.Root({
    phase: Annotation<'start' | 'prepared' | 'selected' | 'failed' | 'published'>(),
  });
  let prepared: Prepared;
  let analysis: Analyzed;
  let result!: Result | Failure;
  const graph = new StateGraph(State)
    .addNode('prepare_daily', async () => {
      const next = await steps.prepare();
      if (next.status === 'failed') result = next;
      else prepared = next;
      return { phase: next.status };
    })
    .addNode('analyze_daily', async () => {
      const next = await steps.analyze(prepared);
      if (next.status === 'failed') result = next;
      else analysis = next;
      return { phase: next.status };
    })
    .addNode('publish_daily', async () => {
      result = await steps.publish(prepared, analysis);
      return { phase: 'published' as const };
    })
    .addEdge(START, 'prepare_daily')
    .addConditionalEdges(
      'prepare_daily',
      (state) => (state.phase === 'prepared' ? 'analyze_daily' : END),
      ['analyze_daily', END],
    )
    .addConditionalEdges(
      'analyze_daily',
      (state) => (state.phase === 'selected' ? 'publish_daily' : END),
      ['publish_daily', END],
    )
    .addEdge('publish_daily', END)
    .compile();
  await graph.invoke({ phase: 'start' }, { callbacks: [] });
  return result;
}
