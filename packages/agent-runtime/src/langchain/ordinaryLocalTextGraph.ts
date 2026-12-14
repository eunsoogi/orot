import { Annotation, END, START, StateGraph } from '@langchain/langgraph/web';
import type { LanguageModelResponse } from '@orot/model-runtime';

// No prompt, response, receipt, or app data is put into graph state. The
// confined delegate owns the model call and consumes the native request.
const OrdinaryTextState = Annotation.Root({
  completed: Annotation<boolean>(),
});

export async function runOrdinaryLocalTextGraph(input: {
  readonly current: () => boolean;
  readonly signal: AbortSignal;
  readonly invokeOnce: (signal: AbortSignal) => Promise<LanguageModelResponse | undefined>;
}): Promise<LanguageModelResponse | undefined> {
  const current = () => !input.signal.aborted && input.current();
  const output: { response?: LanguageModelResponse } = {};
  let entered = false;
  try {
    if (!current()) return;
    const graph = new StateGraph(OrdinaryTextState)
      .addNode('invokeSelectedOrdinaryText', async () => {
        if (entered || !current()) return { completed: false };
        entered = true;
        const response = await input.invokeOnce(input.signal);
        if (!current() || !response) return { completed: false };
        output.response = response;
        return { completed: true };
      })
      .addEdge(START, 'invokeSelectedOrdinaryText')
      .addEdge('invokeSelectedOrdinaryText', END)
      .compile();
    const terminal = await graph.invoke({ completed: false }, { signal: input.signal });
    if (terminal.completed && current()) return output.response;
  } catch {
    // Retirement, cancellation or graph failure never submits to another provider.
  }
}
