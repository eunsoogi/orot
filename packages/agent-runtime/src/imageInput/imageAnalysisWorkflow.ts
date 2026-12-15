import { Annotation, END, START, StateGraph } from '@langchain/langgraph/web';

/**
 * Steps of one photo analysis run, supplied by the feature (meal menu lookup first).
 * Steps own their privacy checks; the graph only fixes their order so no feature can
 * send before photos are prepared and admission (consent, selection, cancellation)
 * passed again.
 */
export interface ImageAnalysisWorkflowSteps<Reply> {
  /** Reads and normalizes the photos; `null` when none is usable. */
  prepare(): Promise<readonly string[] | null>;
  /** Reply used when `prepare` found no usable photo. Nothing is sent. */
  readonly unprepared: Reply;
  /** Rechecks consent and currency right before sending; a reply ends the run unsent. */
  admit(photos: readonly string[]): Promise<Reply | null>;
  /** Sends through the selected model adapter (a LangChain model) and maps the result. */
  analyze(photos: readonly string[]): Promise<Reply>;
}

/**
 * Runs prepare, admit and analyze as LangGraph nodes. The graph has no checkpointer
 * and no callbacks, so photo bytes stay in memory for this run only and never reach
 * a checkpoint table or tracer. Persisting the result remains the caller's job after
 * this returns, which keeps "no write before a valid current result" in one place.
 */
export async function runImageAnalysisWorkflow<Reply>(
  steps: ImageAnalysisWorkflowSteps<Reply>,
): Promise<Reply> {
  const State = Annotation.Root({
    photos: Annotation<readonly string[] | null>(),
    reply: Annotation<Reply | null>(),
  });
  const graph = new StateGraph(State)
    .addNode('prepare_photos', async () => {
      const photos = await steps.prepare();
      return photos ? { photos, reply: null } : { photos: null, reply: steps.unprepared };
    })
    .addNode('admit', async (state) => ({ reply: await steps.admit(state.photos!) }))
    .addNode('analyze', async (state) => ({ reply: await steps.analyze(state.photos!) }))
    .addEdge(START, 'prepare_photos')
    .addConditionalEdges('prepare_photos', (state) => (state.reply === null ? 'admit' : END), [
      'admit',
      END,
    ])
    .addConditionalEdges('admit', (state) => (state.reply === null ? 'analyze' : END), [
      'analyze',
      END,
    ])
    .addEdge('analyze', END)
    .compile();
  const final = await graph.invoke({ photos: null, reply: null }, { callbacks: [] });
  return final.reply as Reply;
}
