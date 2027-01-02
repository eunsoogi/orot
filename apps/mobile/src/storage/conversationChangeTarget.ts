import type { SqlExecutor } from '@orot/storage';
import {
  calledByAnotherName,
  sameRequestedName,
} from '../memory/calledByAnotherName';
import { pointsBack, requestsIn } from '../memory/conversationChangeRequest';
import {
  matchTargets,
  namesNoTarget,
  type ProposedConversationChange,
} from '../memory/conversationChangeText';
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
  const [request] = requests;
  const oneRequest = request && requests.length === 1;
  const exactly = oneRequest
    ? items.filter(item => sameRequestedName(request, item))
    : [];
  if (exactly.length === 1) {
    // A specific but conflicting proposal must not change some other item.
    const item =
      matched.length !== 1 || only === exactly[0] ? exactly[0] : 'several';
    return { item, inItsWords: asIs };
  }
  // Several items can have the same complete name. The writer will still
  // require this conversation to have shown the item singled out by the model.
  if (
    exactly.length > 1 &&
    matched.length === 1 &&
    only &&
    exactly.includes(only)
  )
    return { item: only, inItsWords: asIs };
  if (!exactly.length) {
    const other = oneRequest ? calledByAnotherName(request, items) : undefined;
    if (other && (matched.length !== 1 || only === other.item)) return other;
    if (matched.length === 1) return { item: only, inItsWords: asIs };
  }
  const candidates = exactly.length ? exactly : matched;
  if (pointsBack(question) && (candidates.length || namesNoTarget(target))) {
    const shown = await shownInConversation(tx, source);
    const here = (candidates.length ? candidates : items).filter(item =>
      isShown(shown, item),
    );
    if (here.length === 1) return { item: here[0], inItsWords: asIs };
    if (/방금|마지막|\blast\b/iu.test(question)) {
      const last = await lastLineItem(tx, source.sessionId);
      const item = here.find(({ id }) => id === last);
      if (item) return { item, inItsWords: asIs };
    }
  }
  return { item: candidates.length ? 'several' : undefined, inItsWords: asIs };
}
