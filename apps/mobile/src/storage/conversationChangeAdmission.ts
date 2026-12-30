import type { SqlExecutor } from '@orot/storage';
import { statementToRemember } from '../manualHistory/conversationHistoryIntent';
import {
  asksToCorrect,
  isAbout,
  removalInMessage,
} from '../memory/conversationChangeRequest';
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
      /** The message only pointed at the item, so it can mean just this one. */
      readonly pointed?: boolean;
      readonly origin: { sessionId: string; requestId: string };
    };

/** A model can repeat a call. What this call has removed is not a failure. */
async function removedHere(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  change: ProposedConversationChange,
) {
  const { rows } = await tx.execute(
    `SELECT id, json_extract(copy_json, '$.text') AS text FROM conversation_changes
     WHERE request_id = ? AND item = ? AND action = 'forget' AND state = 'done' AND copy_json IS NOT NULL`,
    [source.requestId, change.item],
  );
  const removed = rows.map(row => ({
    id: String(row.id),
    text: String(row.text),
  }));
  return matchTarget(removed, change.target) !== undefined;
}

/** Decides about one proposal with what is stored now. */
export async function admitConversationChange(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  change: ProposedConversationChange,
  automaticAllowed: boolean,
): Promise<Admitted> {
  const items = await listConversationChangeItems(tx, change.item);
  const found =
    change.action === 'save' ? undefined : matchTarget(items, change.target);
  if (change.action === 'forget') {
    const item = typeof found === 'object' ? found : undefined;
    const asked = removalInMessage(source.question, item?.text ?? '');
    // Only the model, or a text that it read, wants this removal.
    if (asked === 'none') return { status: 'nothing' };
    if (!item && found !== 'several' && (await removedHere(tx, source, change)))
      return { status: 'nothing' };
    if (!item || asked === 'other') return { status: 'refused' };
    return {
      status: 'admitted',
      action: 'forget',
      target: item,
      text: '',
      pointed: asked === 'pointed',
      origin: source,
    };
  }
  if (found === 'several') return { status: 'refused' };
  // A changed fact that nothing holds yet is a new one.
  if (!found && !automaticAllowed) return { status: 'nothing' };
  const from = change.from?.trim() ?? '';
  for (const origin of await findChangeOrigins(tx, source, from)) {
    // Words that are not about the item leave it alone and are a fact of their
    // own. Earlier words change something only when this message asks for it.
    const target =
      found && isAbout(origin.question, found.text) ? found : undefined;
    if (
      target &&
      !source.call &&
      origin.requestId !== source.requestId &&
      !asksToCorrect(source.question)
    )
      return { status: 'nothing' };
    if (!target && !automaticAllowed) continue;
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

/** "기억해" is carried out also when the model proposed nothing for it. */
export function withAskedStatement(
  question: string,
  proposed: readonly ProposedConversationChange[],
): readonly ProposedConversationChange[] {
  const own = proposed.length ? undefined : statementToRemember(question);
  return own
    ? [{ item: 'memory', action: 'save', from: own, text: own }]
    : proposed;
}
