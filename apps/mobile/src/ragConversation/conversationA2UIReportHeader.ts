import { createContext, useContext } from 'react';
import type { ConversationA2UINode } from './conversationA2UI';

/** Presentation options an app-owned result surface may set for its own Text
 * nodes: the heading keeps the header role, stored prose stays selectable when
 * its screen allowed copying, and existing test IDs stay on the text itself.
 * Every value is chosen by app code, never read from wire content; model
 * surfaces have no options. */
export type ConversationA2UIReportOptions = Readonly<{
  headerId?: string;
  selectable?: boolean;
  testIDs?: Readonly<Record<string, string>>;
}>;
export const ConversationA2UIReportHeader = createContext<
  ConversationA2UIReportOptions | undefined
>(undefined);

export function useConversationA2UIReportText(node: ConversationA2UINode) {
  const options = useContext(ConversationA2UIReportHeader);
  return {
    accessibilityRole:
      options?.headerId === node.id ? ('header' as const) : undefined,
    selectable: options?.selectable || undefined,
    testID: options?.testIDs?.[node.id],
  };
}

/** Stack kinds that expose a structural test ID. */
export const conversationA2UIStackTestIDs: ReadonlySet<string> = new Set([
  'Column',
  'List',
  'Card',
]);
