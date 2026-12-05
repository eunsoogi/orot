import { createContext, useContext } from 'react';
import type { ConversationA2UINode } from './conversationA2UI';

/** An app-owned report surface may name the one Text node that is its section
 * heading, so assistive technology still reaches it as a header. The id is
 * chosen by app code, never read from wire content; model surfaces have none. */
export const ConversationA2UIReportHeader = createContext<string | undefined>(
  undefined,
);

export function useConversationA2UIHeaderRole(node: ConversationA2UINode) {
  const id = useContext(ConversationA2UIReportHeader);
  return id !== undefined && node.id === id ? 'header' : undefined;
}

/** Stack kinds that expose a structural test ID. */
export const conversationA2UIStackTestIDs: ReadonlySet<string> = new Set([
  'Column',
  'List',
  'Card',
]);
