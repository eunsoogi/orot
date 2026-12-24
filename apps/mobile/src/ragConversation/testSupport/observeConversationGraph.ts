import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  createProductionChatModel,
  createStatefulTwoNodeGraph,
} from '@orot/agent-runtime';

type Runnable = {
  invoke(input: unknown, config?: unknown): Promise<unknown>;
};
type Graph = Runnable & { nodes: Record<string, { bound: Runnable }> };

export function observeConversationGraph() {
  // Obtain the installed LangGraph prototype through the owning package's
  // existing fixture. We never invoke the fixture. Only the feature workflow
  // can run the named responder or photo nodes observed below.
  const prototype: Graph = Object.getPrototypeOf(createStatefulTwoNodeGraph());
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
  // Watched answers enter through the streaming adapter, which owns `stream`.
  const streaming = createProductionChatModel({
    capabilities: { streaming: false },
  } as Parameters<typeof createProductionChatModel>[0]);
  const stream = jest.spyOn(
    Object.getPrototypeOf(streaming) as BaseChatModel,
    'stream',
  );
  return {
    graph,
    model,
    stream,
    steps,
    expectRoute(
      nodes: string[],
      adapter: string,
      calls = 1,
      /** A watched report enters through the streaming adapter. */
      entry: jest.SpyInstance = model,
    ) {
      expect(graph).toHaveBeenCalledTimes(1);
      let previous = graph.mock.invocationCallOrder[0]!;
      for (const name of nodes) {
        const node = steps.get(name)!;
        expect(node).toHaveBeenCalledTimes(1);
        const order = node.mock.invocationCallOrder[0]!;
        expect(order).toBeGreaterThan(previous);
        previous = order;
      }
      expect(entry).toHaveBeenCalledTimes(calls);
      for (const instance of entry.mock.contexts)
        expect((instance as BaseChatModel)._llmType()).toBe(adapter);
      expect(entry.mock.invocationCallOrder[0]).toBeGreaterThan(previous);
    },
  };
}
