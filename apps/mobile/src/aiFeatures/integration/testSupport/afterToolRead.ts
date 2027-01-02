import type { runRagConversationTurn } from '../../../ragConversation/service';

type Options = Parameters<typeof runRagConversationTurn>[0];

/** Calls `run` right after each tool read, before the model gets its result.
 * The tools stay the same objects, because the app recognizes some by identity. */
export function afterToolRead(options: Options, run: () => Promise<unknown>) {
  for (const tool of options.workflow.tools) {
    const search = tool.search.bind(tool);
    Object.defineProperty(tool, 'search', {
      configurable: true,
      value: async (...args: Parameters<typeof search>) => {
        const found = await search(...args);
        await run();
        return found;
      },
    });
  }
}
