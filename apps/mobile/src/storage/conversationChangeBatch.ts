import type { SqlExecutor } from '@orot/storage';
import type { ProposedConversationChange } from '../memory/conversationChangeText';
import {
  listConversationChangeItems,
  type ConversationChangeItem,
} from './conversationChangeItems';

type Item = ConversationChangeItem;
const identity = ({ kind, id }: Item) => `${kind}:${id}`;

/** Resolve all proposals against the same set of eligible items. Recheck the
 * selected item in the writer before trusting it, and count only committed work. */
export function conversationChangeBatch(
  question: string,
  proposals: readonly ProposedConversationChange[],
) {
  const kinds = new Set(
    proposals.filter(({ action }) => action !== 'save').map(({ item }) => item),
  );
  const applied = new Set<string>();
  const attempted = new Set<string>();
  let original: ReadonlyMap<Item['item'], readonly Item[]> | undefined;
  return {
    repeated(proposal: ProposedConversationChange) {
      const key = JSON.stringify(proposal);
      if (attempted.has(key)) return true;
      attempted.add(key);
      return false;
    },
    async read(tx: SqlExecutor, proposal: ProposedConversationChange) {
      if (proposals.length < 2 || !kinds.size) return undefined;
      if (!original) {
        const stored = new Map<Item['item'], readonly Item[]>();
        for (const kind of kinds)
          stored.set(
            kind,
            await listConversationChangeItems(tx, kind, question),
          );
        original = stored;
      }
      return original.get(proposal.item);
    },
    stillCurrent(item: Item, current: readonly Item[]) {
      const match = current.find(
        now => now.id === item.id && now.kind === item.kind,
      );
      return JSON.stringify(match) === JSON.stringify(item);
    },
    applied: (item: Item) => applied.has(identity(item)),
    committed: (item: Item) => applied.add(identity(item)),
  };
}

export type ConversationChangeBatch = ReturnType<
  typeof conversationChangeBatch
>;
