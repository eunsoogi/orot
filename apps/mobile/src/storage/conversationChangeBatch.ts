import type { SqlExecutor } from '@orot/storage';
import { maxConversationChanges } from '../memory/conversationChangeLimit';
import type { ProposedConversationChange } from '../memory/conversationChangeText';
import type { ConversationChangeSource } from './conversationChangeSources';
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
  proposals?: readonly ProposedConversationChange[],
) {
  const kinds = new Set<Item['item']>(
    proposals
      ? proposals
          .filter(({ action }) => action !== 'save')
          .map(({ item }) => item)
      : ['memory', 'record'],
  );
  const applied = new Set<string>();
  const attempted = new Set<string>();
  let completed = 0;
  let limitNoted = false;
  let original: ReadonlyMap<Item['item'], readonly Item[]> | undefined;
  return {
    repeated(proposal: ProposedConversationChange) {
      const key = JSON.stringify(proposal);
      if (attempted.has(key)) return true;
      attempted.add(key);
      return false;
    },
    async read(tx: SqlExecutor, proposal: ProposedConversationChange) {
      if ((proposals && proposals.length < 2) || !kinds.size) return undefined;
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
    limitReached: () => completed >= maxConversationChanges,
    reserveDone(item?: Item) {
      completed += 1;
      if (item) applied.add(identity(item));
      if (completed === maxConversationChanges && !limitNoted) {
        limitNoted = true;
        return true;
      }
      return false;
    },
    revertDone(item: Item | undefined, notified: boolean) {
      completed = Math.max(0, completed - 1);
      if (item) applied.delete(identity(item));
      if (notified) limitNoted = false;
    },
    didWrite: () => completed > 0,
  };
}

export type ConversationChangeBatch = ReturnType<
  typeof conversationChangeBatch
>;

/** Older callers can identify a completed deletion by its exact stored ID. */
export async function removedHere(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  change: ProposedConversationChange,
) {
  const ids = change.target?.evidence?.ids ?? [change.target?.words ?? ''];
  const { rows } = await tx.execute(
    `SELECT 1 FROM conversation_changes
     WHERE request_id = ? AND session_id = ? AND item = ? AND action = 'forget'
       AND state = 'done' AND item_id IS NOT NULL
       AND (? OR item_id IN (SELECT value FROM json_each(?)))`,
    [
      source.requestId,
      source.sessionId,
      change.item,
      source.call ? 1 : 0,
      JSON.stringify(ids),
    ],
  );
  return rows.length > 0;
}
