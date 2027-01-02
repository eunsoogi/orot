import { mayBundleFacts } from '../memory/statementFacts';
import type { SqlExecutor } from '@orot/storage';
import { asksToRemember } from '../manualHistory/asksToRemember';
import {
  asksToCorrect,
  asksToFix,
  isAbout,
  onlyAsks,
  removalInMessage,
  type NamedHow,
} from '../memory/conversationChangeRequest';
import {
  textToKeep,
  type ProposedConversationChange,
} from '../memory/conversationChangeText';
import { noteSubject } from '../memory/noteSubject';
import { saysTheSame } from '../memory/statementMeaning';
import type { ConversationChangeBatch } from './conversationChangeBatch';
import {
  listConversationChangeItems,
  type ConversationChangeItem,
} from './conversationChangeItems';
import { narrowStoredFact } from './conversationChangeRemainder';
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
  const ids = change.target?.evidence?.ids ?? [change.target?.words ?? ''];
  // Each live tool call owns one receipt. Text turns can submit several items;
  // in those turns, only an exact removed ID can stand for a finished deletion.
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
  verifiedFact?: string,
  batch?: ConversationChangeBatch,
): Promise<Admitted> {
  if (change.action === 'forget' && (await removedHere(tx, source, change)))
    return { status: 'nothing' };
  const original = await batch?.read(tx, change);
  const current = await listConversationChangeItems(
    tx,
    change.item,
    source.question,
  );
  const items = change.action !== 'save' && original ? [...original] : current;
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
  if (proposed && proposed !== 'several') {
    if (batch?.applied(proposed)) return { status: 'nothing' };
    if (original && !batch?.stillCurrent(proposed, current))
      return { status: 'refused', unclear: true };
  }
  const request = inItsWords(source.question);
  const narrowed =
    proposed === 'several'
      ? 'ambiguous'
      : narrowStoredFact(proposed, request, change.action === 'forget');
  const several = narrowed === 'ambiguous';
  let found = narrowed === 'ambiguous' ? undefined : narrowed;
  const originalIndex = found && items.findIndex(item => item.id === found?.id);
  if (found && originalIndex !== undefined && originalIndex >= 0)
    items[originalIndex] = found;
  if (change.action === 'forget') {
    const asked = removalInMessage(request, found, items);
    // Only the model, or a text that it read, wants this removal.
    if (asked === 'none') return { status: 'nothing' };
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
      origin.requestId === source.requestId ? verifiedFact : undefined,
    );
    if (!text) continue;
    if (target && saysTheSame(text, target.text)) return { status: 'nothing' };
    const others =
      change.item === 'memory'
        ? [...current, ...(await listConversationChangeItems(tx, 'record'))]
        : current;
    if (
      others.some(
        item =>
          item.id !== target?.id &&
          !item.closed &&
          saysTheSame(item.text, text),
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
        ? current.find(
            item =>
              hasOwnText(item) &&
              !item.closed &&
              !mayBundleFacts(item.text) &&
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
