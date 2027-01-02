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
  matchTargets,
  textToKeep,
  type ProposedConversationChange,
} from '../memory/conversationChangeText';
import { noteSubject } from '../memory/noteSubject';
import { saysTheSame } from '../memory/statementMeaning';
import {
  removedHere,
  type ConversationChangeBatch,
} from './conversationChangeBatch';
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
import {
  requestedAction,
  requestedChangeScope,
  scopedChangeItems,
} from './conversationChangeTargetScope';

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
      readonly said?: string;
      /** The message only pointed at the item, so it can mean just this one. */
      readonly pointed?: boolean;
      readonly origin: { sessionId: string; requestId: string };
    };

/** Whether the person wrote this item, so that they can correct it. */
const hasOwnText = ({ kind }: ConversationChangeItem) =>
  kind !== 'bookmark' && kind !== 'review';

const toItem = (how: ReturnType<typeof isAbout>): NamedHow =>
  how && how !== 'other' ? how : 'pointed';

export async function admitConversationChange(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  change: ProposedConversationChange,
  automaticAllowed: boolean,
  verifiedFact?: string,
  batch?: ConversationChangeBatch,
): Promise<Admitted> {
  if (
    change.action === 'forget' &&
    !source.call?.batch &&
    (await removedHere(tx, source, change))
  )
    return { status: 'nothing' };
  const action = requestedAction(source.question);
  if (action && action !== change.action)
    return { status: 'refused', unclear: true };
  const original = await batch?.read(tx, change);
  const current = await listConversationChangeItems(
    tx,
    change.item,
    source.question,
  );
  let items =
    change.action === 'save'
      ? current
      : scopedChangeItems(source.question, original ?? current);
  const settled = async (how: NamedHow, item: ConversationChangeItem) =>
    how === 'named' ||
    Boolean(source.call && change.target?.evidence) ||
    isShown(await shownInConversation(tx, source), item);
  const { item: proposed, inItsWords } =
    change.action === 'save'
      ? { item: undefined, inItsWords: (text: string) => text }
      : await findChangeTarget(tx, source, change, items);
  if (proposed && proposed !== 'several') {
    const [named, another] = action
      ? matchTargets(original ?? current, change.target)
      : [];
    if (named && !another && named.id !== proposed.id)
      return { status: 'refused', unclear: true };
    if (batch?.applied(proposed)) return { status: 'nothing' };
    if (original && !batch?.stillCurrent(proposed, current))
      return { status: 'refused', unclear: true };
  }
  let request = inItsWords(source.question);
  if (proposed && proposed !== 'several' && change.action !== 'save') {
    const scope = requestedChangeScope(request, change.action, proposed, items);
    if (!scope) return { status: 'refused', unclear: true };
    request = scope.question;
    items = scope.items;
  }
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
    const said =
      place.requestId === source.requestId ? request : origin.question;
    const about = found && isAbout(said, found, items);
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
      if (onlyAsks(said)) return { status: 'nothing' };
      const { text = '' } = change;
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
      fixes ? said : origin.question,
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
      !fixes &&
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
