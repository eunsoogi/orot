import {
  correctionReference,
  removalReference,
} from '../memory/conversationChangeRequest';
import { namedBy } from '../memory/statementNames';
import { mayBundleFacts, statementFacts } from '../memory/statementFacts';
import type { ConversationChangeItem } from './conversationChangeItems';

/** An older note can hold more than the fact that was named. Narrow only a
 * demonstrably independent part; otherwise keep the entire original. */
export function narrowStoredFact(
  item: ConversationChangeItem | undefined,
  asked: string,
  removing: boolean,
): ConversationChangeItem | 'ambiguous' | undefined {
  if (
    !item ||
    (item.kind !== 'manual_history' && item.kind !== 'statement') ||
    !mayBundleFacts(item.text)
  )
    return item;
  if (item.kind === 'statement') return 'ambiguous';
  const parts = statementFacts(item.text);
  const reference = removing
    ? removalReference(asked).wanted
    : correctionReference(asked);
  const matching = parts.filter(
    part => namedBy(reference, { text: part.text }, true) instanceof Set,
  );
  if (matching.length !== 1) return 'ambiguous';
  return {
    ...item,
    text: matching[0]!.text,
    retainedFacts: parts
      .filter(part => part !== matching[0])
      .map(part => part.text),
  };
}
