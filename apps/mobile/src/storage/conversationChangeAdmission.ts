import type { SqlExecutor } from '@orot/storage';
import { conversationHistoryIntent } from '../manualHistory/conversationHistoryIntent';
import {
  factKey,
  matchTarget,
  textToKeep,
  type ProposedConversationChange,
} from '../memory/conversationChangeText';
import { noteSubject } from '../memory/noteSubject';
import {
  listConversationChangeItems,
  type ConversationChangeItem,
} from './conversationChangeItems';
import {
  findChangeOrigins,
  type ConversationChangeSource,
} from './conversationChangeSources';

type Admitted =
  | { readonly status: 'nothing' }
  | { readonly status: 'refused' }
  | {
      readonly status: 'admitted';
      readonly action: 'save' | 'change' | 'forget';
      readonly target?: ConversationChangeItem;
      readonly text: string;
      readonly origin: { sessionId: string; requestId: string };
    };

/** Decides about one proposal with what is stored now. */
export async function admitConversationChange(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  change: ProposedConversationChange,
  automaticAllowed: boolean,
): Promise<Admitted> {
  const items = await listConversationChangeItems(tx, change.item);
  const target =
    change.action === 'save' ? undefined : matchTarget(items, change.target);
  if (target === 'several' || (change.action === 'forget' && !target))
    return { status: 'refused' };
  if (change.action === 'forget')
    return {
      status: 'admitted',
      action: 'forget',
      target,
      text: '',
      origin: source,
    };
  // A changed fact that nothing holds yet is a new one.
  if (!target && !automaticAllowed) return { status: 'nothing' };
  const from = change.from?.trim() ?? '';
  for (const origin of await findChangeOrigins(tx, source, from)) {
    const text = textToKeep(
      { ...change, from: origin.from },
      origin.question,
      target?.text,
    );
    if (!text) continue;
    const key = factKey(text);
    if (target && key === factKey(target.text)) return { status: 'nothing' };
    const others =
      change.item === 'memory'
        ? [...items, ...(await listConversationChangeItems(tx, 'record'))]
        : items;
    // A fact that is stored already gives no second item and no status line.
    if (others.some(item => item !== target && factKey(item.text) === key))
      return target
        ? { status: 'admitted', action: 'forget', target, text: '', origin }
        : { status: 'nothing' };
    // A newer reply preference or routine takes the place of the older one.
    const subject = noteSubject(text);
    const older =
      target ??
      (change.item === 'memory' && !subject.startsWith('sentence:')
        ? items.find(item => noteSubject(item.text) === subject)
        : undefined);
    return {
      status: 'admitted',
      action: older ? 'change' : 'save',
      target: older,
      text,
      origin,
    };
  }
  return { status: 'refused' };
}

// A sentence with a verb, so that "내 병을 기억해" alone states nothing.
const statement =
  /(?:[다요죠네음함임지야어아해])\s*[.!。]?$|^(?:i|my|i['’]m)\b.+\s/iu;

/** "기억해" is carried out also when the model proposed nothing for it. */
export function withAskedStatement(
  question: string,
  proposed: readonly ProposedConversationChange[],
): readonly ProposedConversationChange[] {
  const own = proposed.length ? undefined : conversationHistoryIntent(question);
  return own && statement.test(own)
    ? [{ item: 'memory', action: 'save', from: own, text: own }]
    : proposed;
}
