import type { SqlExecutor } from '@orot/storage';
import { asksToRemember } from '../manualHistory/asksToRemember';
import {
  asksToCorrect,
  asksToFix,
  isAbout,
  kindInRequest,
  onlyAsks,
  removalInMessage,
  type NamedHow,
} from '../memory/conversationChangeRequest';
import {
  matchTarget,
  textToKeep,
  type ProposedConversationChange,
} from '../memory/conversationChangeText';
import { noteSubject } from '../memory/noteSubject';
import { saysTheSame, statedInRequest } from '../memory/statementMeaning';
import {
  listConversationChangeItems,
  type ConversationChangeItem,
} from './conversationChangeItems';
import { shownInConversation } from './conversationChangeShown';
import {
  findChangeOrigins,
  type ConversationChangeSource,
} from './conversationChangeSources';
import { findChangeTarget, isShown } from './conversationChangeTarget';

type Admitted =
  | { readonly status: 'nothing' }
  | {
      readonly status: 'refused';
      /** Several items fit, and nothing in the conversation tells which one. */
      readonly unclear?: boolean;
    }
  | {
      readonly status: 'admitted';
      readonly action: 'save' | 'change' | 'forget';
      readonly target?: ConversationChangeItem;
      readonly text: string;
      /** The message that asks for the new text. */
      readonly said?: string;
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

/** Whether the person wrote this item, so that they can correct it. */
const hasOwnText = ({ kind }: ConversationChangeItem) =>
  kind !== 'bookmark' && kind !== 'review';

/** A request that only says to change something means the item it points at. */
const toItem = (how: ReturnType<typeof isAbout>): NamedHow =>
  how && how !== 'other' ? how : 'pointed';

/** Decides about one proposal with what is stored now. */
export async function admitConversationChange(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  change: ProposedConversationChange,
  automaticAllowed: boolean,
): Promise<Admitted> {
  const items = await listConversationChangeItems(
    tx,
    change.item,
    source.question,
  );
  // The app checks this for every model: a request that does not settle the
  // item itself means one that this conversation has shown or used. On a call
  // the app found the evidence in the lookups of that same call.
  const settled = async (how: NamedHow, item: ConversationChangeItem) =>
    how === 'named' ||
    Boolean(source.call && change.target?.evidence) ||
    isShown(await shownInConversation(tx, source), item);
  const { item: proposed, inItsWords } =
    change.action === 'save'
      ? { item: undefined, inItsWords: (text: string) => text }
      : await findChangeTarget(tx, source, change, items);
  const request = inItsWords(source.question);
  const several = proposed === 'several';
  let found = several ? undefined : proposed;
  if (change.action === 'forget') {
    const asked = removalInMessage(request, found, items);
    // Only the model, or a text that it read, wants this removal.
    if (asked === 'none') return { status: 'nothing' };
    if (!found && !several && (await removedHere(tx, source, change)))
      return { status: 'nothing' };
    // Nothing fits, or the person named something else.
    if (!found || asked === 'other' || !(await settled(asked, found)))
      return { status: 'refused', unclear: true };
    return {
      status: 'admitted',
      action: 'forget',
      target: found,
      text: '',
      pointed: asked === 'pointed',
      origin: source,
    };
  }
  if (several) return { status: 'refused', unclear: true };
  const fixes = change.action === 'change' && asksToFix(source.question);
  // A request to change something is not a fact of its own.
  if (fixes && !found) return { status: 'refused', unclear: true };
  // The request itself names something that this item is not.
  if (fixes && found && isAbout(request, found, items) === 'other')
    return { status: 'refused', unclear: true };
  // An answer that the person kept, or a list that they reviewed, has no text of
  // theirs to correct. What they say about it otherwise is a fact of its own.
  if (found && !hasOwnText(found)) {
    if (fixes) return { status: 'refused' };
    found = undefined;
  }
  // A changed fact that nothing holds yet is a new one.
  if (!found && !automaticAllowed) return { status: 'nothing' };
  const from = change.from?.trim() ?? '';
  for (const place of await findChangeOrigins(tx, source, from)) {
    const origin =
      place.requestId === source.requestId
        ? {
            ...place,
            question: inItsWords(place.question),
            from: inItsWords(place.from),
          }
        : place;
    // Words that are not about the item leave it alone and are a fact of their
    // own. Earlier words change something only when this message asks for it.
    const about = found && isAbout(origin.question, found, items);
    const how =
      about && about !== 'other'
        ? about
        : found && fixes
          ? toItem(isAbout(request, found, items))
          : undefined;
    const target = how && found;
    if (
      target &&
      !source.call &&
      origin.requestId !== source.requestId &&
      !asksToCorrect(source.question)
    )
      return { status: 'nothing' };
    if (target && !(await settled(how, target)))
      return { status: 'refused', unclear: true };
    if (target?.kind === 'appointment' || target?.kind === 'meal') {
      // Its new time and words are checked against this message when they are
      // written.
      if (onlyAsks(origin.question)) return { status: 'nothing' };
      const { text = '' } = change;
      const said = origin.question;
      return {
        status: 'admitted',
        action: 'change',
        target,
        text,
        said,
        origin,
      };
    }
    if (!target && !automaticAllowed) continue;
    const text = textToKeep(
      { ...change, from: origin.from },
      origin.question,
      target?.text,
      asksToRemember(source.question),
    );
    if (!text) continue;
    if (target && saysTheSame(text, target.text)) return { status: 'nothing' };
    const others =
      change.item === 'memory'
        ? [...items, ...(await listConversationChangeItems(tx, 'record'))]
        : items;
    // A fact that is stored already gives no second item and no status line.
    if (
      others.some(
        item => item !== target && !item.closed && saysTheSame(item.text, text),
      )
    )
      return target
        ? { status: 'admitted', action: 'forget', target, text: '', origin }
        : { status: 'nothing' };
    // A newer reply preference or routine takes the place of the older one.
    const subject = noteSubject(text);
    const older =
      target ??
      (change.item === 'memory' && !subject.startsWith('sentence:')
        ? items.find(
            item =>
              hasOwnText(item) &&
              !item.closed &&
              noteSubject(item.text) === subject,
          )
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

/** What the person asks to do with a recording, a document or Apple Health data
 * gets its line also when the model proposed nothing for it. */
export function withAskedKind(
  question: string,
  proposed: readonly ProposedConversationChange[],
): readonly ProposedConversationChange[] {
  const fixed = proposed.length ? undefined : kindInRequest(question);
  return fixed
    ? [{ item: 'record', action: 'forget', fixed, target: { words: '' } }]
    : proposed;
}

/** "기억해" is carried out also when the model proposed nothing for it. */
export function withAskedStatement(
  question: string,
  proposed: readonly ProposedConversationChange[],
): readonly ProposedConversationChange[] {
  const own = proposed.length ? undefined : statedInRequest(question);
  return own
    ? [{ item: 'memory', action: 'save', from: own, text: own }]
    : proposed;
}
