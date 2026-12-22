import { conversationToolDescriptions } from '../conversationToolDeclarations';

type Listed = {
  readonly id?: string;
  readonly name?: string;
  readonly description?: string;
};
const shared: Readonly<Record<string, string>> = conversationToolDescriptions;

/** The IDs of one list, and a failure when any declared tool in it says
 * something else than its one shared description. */
export function idsOfSharedTools(tools: readonly Listed[]): string[] {
  return tools.map(({ id, name, description }) => {
    const tool = (id ?? name)!;
    if (Object.hasOwn(shared, tool) && description !== shared[tool])
      throw new Error(`${tool} has a second description: ${description}`);
    return tool;
  });
}
