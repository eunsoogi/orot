import type { SqlExecutor } from '@orot/storage';
import { calledByAnotherName } from '../memory/calledByAnotherName';
import { pointsBack, requestsIn } from '../memory/conversationChangeRequest';
import {
  matchTargets,
  namesNoTarget,
  type ProposedConversationChange,
} from '../memory/conversationChangeText';
import { namedBy } from '../memory/statementNames';
import type { ConversationChangeItem } from './conversationChangeItems';
import { lastLineItem, shownInConversation } from './conversationChangeShown';
import type { ConversationChangeSource } from './conversationChangeSources';

type Item = ConversationChangeItem;

/** Whether an answer of this conversation showed or used this item. */
export const isShown = (shown: ReadonlySet<string>, item: Item) =>
  shown.has(item.id) || Boolean(item.sources?.some(id => shown.has(id)));

/** The item that a proposal is about, and how to read the person's message. */
export type ConversationChangeTargetFound = {
  readonly item: Item | 'several' | undefined;
  /** The message with the name of the item in the place of another name. */
  readonly inItsWords: (text: string) => string;
};

/** Finds the item of a change or a removal. The model proposes one, and only the
 * person's own request can settle it by another name or by pointing back. */
export async function findChangeTarget(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  { target }: ProposedConversationChange,
  items: readonly Item[],
): Promise<ConversationChangeTargetFound> {
  const { question } = source;
  const asIs = (text: string) => text;
  const matched = matchTargets(items, target);
  const [only] = matched;
  const requests = requestsIn(question);
  // The same name comes first. Another one counts when no item has the same.
  const named = requests.some(request =>
    items.some(item => namedBy(request, item, true) instanceof Set),
  );
  const [request] = requests;
  const other =
    request && requests.length === 1 && !named
      ? calledByAnotherName(request, items)
      : undefined;
  if (other && (matched.length !== 1 || only === other.item)) return other;
  if (matched.length === 1) return { item: only, inItsWords: asIs };
  if (pointsBack(question) && (matched.length > 0 || namesNoTarget(target))) {
    const shown = await shownInConversation(tx, source);
    const here = (matched.length ? matched : items).filter(item =>
      isShown(shown, item),
    );
    if (here.length === 1) return { item: here[0], inItsWords: asIs };
    if (/방금|마지막|\blast\b/iu.test(question)) {
      const last = await lastLineItem(tx, source.sessionId);
      const item = here.find(({ id }) => id === last);
      if (item) return { item, inItsWords: asIs };
    }
  }
  return { item: matched.length ? 'several' : undefined, inItsWords: asIs };
}
