import { BaseChatModel } from '@langchain/core/language_models/chat_models';

// Resolve the graph package from its owner. Mobile intentionally has no direct
// LangGraph dependency. The spies call through to the installed implementations.
const { resolve } = require as unknown as {
  resolve(id: string, options?: { paths: string[] }): string;
};
const { dirname } = require('node:path') as { dirname(path: string): string };
const graphModule = resolve('@langchain/langgraph/web', {
  paths: [dirname(resolve('@orot/agent-runtime'))],
});

type Runnable = {
  invoke(input: unknown, config?: unknown): Promise<unknown>;
};
type Graph = Runnable & { nodes: Record<string, { bound: Runnable }> };

export function observeConversationGraph() {
  const { CompiledStateGraph } = jest.requireActual<{
    CompiledStateGraph: { prototype: Graph };
  }>(graphModule);
  const prototype = CompiledStateGraph.prototype;
  const invoke = prototype.invoke;
  const steps = new Map<string, jest.SpiedFunction<Runnable['invoke']>>();
  const graph = jest.spyOn(prototype, 'invoke').mockImplementation(function (
    this: Graph,
    ...args
  ) {
    // Observe the bound runnables, not just the existence of a compiled node.
    for (const [name, node] of Object.entries(this.nodes)) {
      if (name !== '__start__')
        steps.set(name, jest.spyOn(node.bound, 'invoke'));
    }
    return invoke.apply(this, args);
  });
  const model = jest.spyOn(BaseChatModel.prototype, 'invoke');
  return {
    graph,
    model,
    steps,
    expectRoute(nodes: string[], adapter: string) {
      expect(graph).toHaveBeenCalledTimes(1);
      let previous = graph.mock.invocationCallOrder[0]!;
      for (const name of nodes) {
        const node = steps.get(name)!;
        expect(node).toHaveBeenCalledTimes(1);
        const order = node.mock.invocationCallOrder[0]!;
        expect(order).toBeGreaterThan(previous);
        previous = order;
      }
      expect(model).toHaveBeenCalledTimes(1);
      expect((model.mock.contexts[0] as BaseChatModel)._llmType()).toBe(
        adapter,
      );
      expect(model.mock.invocationCallOrder[0]).toBeGreaterThan(previous);
    },
  };
}
